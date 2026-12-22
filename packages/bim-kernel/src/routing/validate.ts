import { fineLengthText, lengthText, unitSystemOf, type UnitSystem } from "../display-units";
import type { KernelErrorCode } from "../model";
import { resolveConnectors } from "../parts";
import type { BimElement, ElementId, ModelSettings, PartInstance } from "../types";
import { angleBetween, connectorRunFit, dist3, isPlumbLeg, len3, partConnector, segmentAxis, segmentLength3 } from "./geometry";
import { segmentWidthAxis, straightPiece, transitionSeat } from "./fittings/geometry";
import { shortestStraightMm } from "./pipe/geometry";
import { domainHasFamilies, familyMismatch, fittingFamily, missingFittingFamilyOwnerWords, paramIssue } from "./fittings/library";
import { sizeWidth, sizeHeight, branchFitMessage, riserBranchFitTarget, systemRules, connectorDomainOf, domainWord, profileSizeIssue, sameSize, sizeFitsDomain, sizeLabel, transitionReason } from "./rules";
import { isFaceConnection, isBranchTakeoff, orphanedFittingReason } from "./topology";
import { onItsSide } from "./orientation";
import { joinedFramesDeg, planHeadingDeg, planHeadingOk } from "./route-angles";
import { workingAngleOf } from "../work-frame";
import { isSlopeAt, planStepsFor, pipeTurnAngles, runSlopeAngles, turnAnglesWords } from "./pipe/turn-angles";
import { isPitchedOrLevel } from "./pipe/gravity";
import { MAX_PITCH_IN_PER_FT } from "./pipe/design";
import { pipeRoutingIssues } from "./pipe/run-checks";
import { isDoubleBranch, OPPOSITE_BRANCH_PORT, oppositeHostedOn } from "./hosted-double";
import type { MepSystem, PortRef, RunFitting, RunSegment } from "./types";
import { heightFrameOf, portInfoIn } from "./levels-across";
import { runLabel } from "./run-label";
import { endJoinsAcrossSystems, serviceBranchesFrom } from "./service-branch";
import { takeoffPairs } from "./takeoff-faces";

type Elements = Readonly<Record<string, BimElement>>;

export { runLabel };

/** Elbow turn tolerance on pipe: the pitch limit plus half a degree (still < 11.25° so 22½°/45°/90° turns stay disjoint). */
export const PIPE_TURN_TOLERANCE_DEG = (Math.atan(MAX_PITCH_IN_PER_FT / 12) * 180) / Math.PI + 0.5;

export interface RunIssue {
  readonly code: KernelErrorCode;
  readonly message: string;
  readonly elementIds: readonly ElementId[];
}

/** Closest a branch may sit to either end of its trunk, and to the next branch. */
export function branchClearance(domain: RunSegment["domain"], settings: ModelSettings): { end: number; spacing: number } {
  return domain === "duct" ? { end: settings.tapEndClearanceMm, spacing: settings.minTapSpacingMm } : { end: 100, spacing: 150 };
}

/** A part as people name it: its mark, else what it is ("Ceiling diffuser", from the family name). */
export function partLabelOf(elements: Elements, part: PartInstance): string {
  if (part.mark) return part.mark;
  const type = elements[part.typeId];
  return type?.kind === "part_type" ? (type.definition.familyName.split(",")[0] ?? type.definition.familyName).trim() : part.id;
}

function systemOf(elements: Elements, el: RunSegment | RunFitting, issues: RunIssue[]): MepSystem | null {
  const level = elements[el.levelId];
  if (!level || level.kind !== "level") {
    issues.push({ code: "element_not_found", message: `${runLabel(elements, el)} is on level ${el.levelId}, which does not exist`, elementIds: [el.id] });
    return null;
  }
  const system = elements[el.systemId];
  if (!system || system.kind !== "mep_system") {
    issues.push({ code: "element_not_found", message: `${runLabel(elements, el)} belongs to system ${el.systemId}, which does not exist`, elementIds: [el.id] });
    return null;
  }
  if (system.domain !== el.domain) {
    issues.push({ code: "invalid_value", message: `${system.name} is a ${domainWord(system.domain)} system; a ${domainWord(el.domain)} can't belong to it`, elementIds: [el.id] });
    return null;
  }
  return system;
}

/** One link: the far side exists, points back, meets at the same point, and fits (size, system, kind of connector). */
function linkIssues(elements: Elements, el: BimElement, port: string, link: PortRef, tol: number, issues: RunIssue[], units: UnitSystem): void {
  // Across floors (a riser to a diffuser below): both sides' heights from this element's floor.
  const frame = heightFrameOf(el);
  const here = portInfoIn(elements, { elementId: el.id, port }, frame);
  const there = portInfoIn(elements, link, frame);
  const other = elements[link.elementId];
  const name = el.kind === "part" ? partLabelOf(elements, el) : el.kind === "run_segment" || el.kind === "run_fitting" ? runLabel(elements, el) : el.id;
  if (!here || !there || !other) {
    issues.push({ code: "disconnected", message: `${name} is connected to ${link.elementId}, which is no longer there`, elementIds: [el.id] });
    return;
  }
  if (there.link?.elementId !== el.id || there.link.port !== port) {
    issues.push({ code: "disconnected", message: `${name} and ${link.elementId} disagree about their connection`, elementIds: [el.id, other.id] });
    return;
  }
  const gap = dist3(here.position, there.position);
  if (gap > tol) {
    issues.push({ code: "disconnected", message: `${name} is ${fineLengthText(gap, units)} away from what it connects to`, elementIds: [el.id, other.id] });
    return;
  }
  if (el.kind === "run_segment" && !el.flex && foldsBack(el, port, other, link)) {
    issues.push({ code: "unsupported_geometry", message: `${name} doubles back on ${other.kind === "run_segment" || other.kind === "run_fitting" ? runLabel(elements, other) : other.id} where they join; the run would fold over itself`, elementIds: [el.id, other.id] });
    return;
  }
  // Size, system and connector kind are checked once, from the run side.
  if (el.kind !== "run_segment" && el.kind !== "run_fitting") return;
  const mine = here.size;
  if (!mine) return;
  if (other.kind === "part") {
    const type = elements[other.typeId];
    if (!type || type.kind !== "part_type") return;
    const conn = resolveConnectors(type.definition, other.values).find((c) => c.id === link.port);
    const system = elements[el.systemId];
    if (!conn || system?.kind !== "mep_system") return;
    const partName = partLabelOf(elements, other);
    if (conn.domain !== connectorDomainOf(el.domain)) {
      issues.push({ code: "profile_incompatible", message: `${partName}'s ${conn.label.toLowerCase()} takes ${conn.domain}, not ${domainWord(el.domain)}`, elementIds: [el.id, other.id] });
    } else if (conn.systemKind !== system.systemKind) {
      issues.push({ code: "profile_incompatible", message: `${partName}'s ${conn.label.toLowerCase()} is ${systemRules(conn.systemKind).label.toLowerCase()}; this run is ${system.name}`, elementIds: [el.id, other.id] });
    } else {
      const fit = connectorRunFit(conn, mine);
      if (fit === "direct") return;
      const message = typeof fit === "object" ? fit.refused : `${partName}'s ${conn.label.toLowerCase()} doesn't fit ${sizeLabel(mine)}; it needs a transition`;
      issues.push({ code: "profile_incompatible", message, elementIds: [el.id, other.id] });
    }
    return;
  }
  if (other.kind === "run_segment" || other.kind === "run_fitting") {
    if (other.systemId !== el.systemId && !endJoinsAcrossSystems((id) => elements[id], el, port, other, link.port)) {
      issues.push({ code: "profile_incompatible", message: `${runLabel(elements, el)} and ${runLabel(elements, other)} are on different systems`, elementIds: [el.id, other.id] });
      return;
    }
    if (there.size && !sameSize(mine, there.size)) {
      issues.push({ code: "profile_incompatible", message: `${runLabel(elements, el)} meets ${runLabel(elements, other)} with no transition`, elementIds: [el.id, other.id] });
    }
  }
}

/**
 * The first problem validation would raise for one linked port: the far side
 * gone or not linking back, the two ends apart, a fold back, or (from a run's
 * side) a domain, system or size that doesn't fit. Null when the link is
 * sound. A command that joins a port checks it here, so it refuses exactly
 * what validation would flag, in the same words.
 */
export function linkProblem(elements: Elements, el: BimElement, port: string, settings: ModelSettings): RunIssue | null {
  const here = el.kind === "part" ? el.links?.[port] : el.kind === "run_segment" ? el.links[port as "start" | "end"] : el.kind === "run_fitting" ? el.ports.find((p) => p.id === port)?.link : undefined;
  if (!here) return null;
  const issues: RunIssue[] = [];
  linkIssues(elements, el, port, here, settings.connectorToleranceMm, issues, unitSystemOf(settings));
  return issues[0] ?? null;
}

/** A takeoff hosted on another system's run: the takeoff's service branches off the host's (`SERVICE_BRANCH_POINT`). */
function hostedAcrossSystems(elements: Elements, takeoff: RunSegment | RunFitting, host: RunSegment): boolean {
  const sa = elements[takeoff.systemId];
  const sb = elements[host.systemId];
  if (sa?.kind !== "mep_system" || sb?.kind !== "mep_system" || sa.systemKind === sb.systemKind || takeoff.domain !== host.domain) return false;
  return serviceBranchesFrom(sa.systemKind, sb.systemKind);
}

/** Unit direction of a straight piece leaving its `port` end ("start" or "end"), or null for a piece with no length. */
function awayFrom(seg: RunSegment, port: string): { x: number; y: number; z: number } | null {
  const [from, to] = port === "start" ? [seg.start, seg.end] : [seg.end, seg.start];
  const d = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
  const len = Math.hypot(d.x, d.y, d.z);
  return len < 1e-6 ? null : { x: d.x / len, y: d.y / len, z: d.z / len };
}

/**
 * A straight piece turned back more than 90° on what it joins (a piece pulled
 * past its other end by a move): with another straight piece, both leave the
 * joint the same way; with a fitting, it runs back into the opening. Checked
 * once per pair (straight pieces from the lower id, fittings from the piece).
 */
function foldsBack(seg: RunSegment, port: string, other: BimElement, link: PortRef): boolean {
  const mine = awayFrom(seg, port);
  if (!mine) return false;
  if (other.kind === "run_segment") {
    if (other.flex || other.id < seg.id) return false;
    const theirs = awayFrom(other, link.port);
    return theirs !== null && mine.x * theirs.x + mine.y * theirs.y + mine.z * theirs.z > 1e-6;
  }
  if (other.kind === "run_fitting") {
    const opening = other.ports.find((p) => p.id === link.port)?.direction;
    return opening !== undefined && mine.x * opening.x + mine.y * opening.y + mine.z * opening.z < -1e-6;
  }
  return false;
}

/**
 * The facings of what a straight piece joins at its two ends, in model axes: a part's connector, the other
 * openings of the fitting there (or, for a takeoff with one opening, the trunk it sits on), or the straight
 * piece it meets end to end. A plumb offset has no heading, so follow it to the next facing.
 * Stop at a branch rather than borrowing a frame from a different run.
 */
function joinedFacings(elements: Elements, el: RunSegment): { x: number; y: number; z: number }[] {
  const out: { x: number; y: number; z: number }[] = [];
  const pending = [el.links.start, el.links.end];
  const seen = new Set([el.id]);
  while (pending.length) {
    const link = pending.pop();
    if (!link || seen.has(link.elementId)) continue;
    seen.add(link.elementId);
    const other = elements[link.elementId];
    if (other?.kind === "part") {
      const type = elements[other.typeId];
      const w = type?.kind === "part_type" ? partConnector(other, type, link.port) : null;
      if (w) out.push(w.direction);
    } else if (other?.kind === "run_fitting") {
      for (const p of other.ports) {
        if (p.id === link.port) continue;
        if (planHeadingDeg(p.direction) !== null) out.push(p.direction);
        else if (other.ports.length === 2) pending.push(p.link);
      }
      const host = other.host ? elements[other.host.segmentId] : undefined;
      if (host?.kind === "run_segment") out.push(segmentAxis(host));
    } else if (other?.kind === "run_segment") {
      const axis = segmentAxis(other);
      if (planHeadingDeg(axis) !== null) out.push(axis);
      else if (link.port === "start" || link.port === "end") pending.push(other.links[link.port === "start" ? "end" : "start"]);
    }
  }
  return out;
}

function segmentIssues(elements: Elements, el: RunSegment, settings: ModelSettings, issues: RunIssue[]): void {
  const system = systemOf(elements, el, issues);
  if (!system) return;
  if (!sizeFitsDomain(el.size, el.domain)) {
    issues.push({ code: "invalid_value", message: `${sizeLabel(el.size)} is not a ${domainWord(el.domain)} size`, elementIds: [el.id] });
    return;
  }
  const d = { x: el.end.x - el.start.x, y: el.end.y - el.start.y, z: el.end.z - el.start.z };
  const flat = Math.abs(d.z) < 0.01;
  if (el.domain === "profile") {
    const reason = profileSizeIssue(system.systemKind, el.size);
    if (reason) issues.push({ code: "invalid_value", message: reason, elementIds: [el.id] });
    if (!flat || el.branches.length || Object.values(el.links).some((link) => elements[link.elementId]?.kind === "part")) {
      issues.push({ code: "unsupported_geometry", message: "Profile paths stay level and do not support branches or equipment connectors", elementIds: [el.id] });
    }
  }
  const plumb = isPlumbLeg(d);
  // A pipe turns, slopes and heads at the angles its elbows are made for (45° / 90° unless a family in force makes others).
  const pipeAngles = el.domain === "pipe" && el.size.shape === "pipe" ? pipeTurnAngles(system.systemKind, el.size) : undefined;
  const slopeAngles = runSlopeAngles(el.domain, system.systemKind, el.size);
  const sloped = !flat && !plumb && (Math.abs(Math.abs(d.z) - Math.hypot(d.x, d.y)) < 0.01 * Math.max(1, Math.hypot(d.x, d.y) / 1000) || isSlopeAt(d, slopeAngles));
  // Pipe may also be pitched a little off level (a drain at 1/4" per ft), up to the pitch limit.
  const pitched = el.domain === "pipe" && !flat && !plumb && isPitchedOrLevel(el);
  const workDeg = workingAngleOf({ elements });
  if (el.flex) {
    if (el.domain !== "duct" || el.size.shape !== "round") issues.push({ code: "invalid_value", message: `${runLabel(elements, el)} is flex, which is round duct`, elementIds: [el.id] });
    if (el.branches.length > 0) issues.push({ code: "unsupported_geometry", message: `Branches can't leave flex; ${runLabel(elements, el)} has some`, elementIds: [el.id, ...el.branches] });
  } else if (!(plumb || ((flat || sloped || pitched) && (planHeadingOk(el.domain, d, pipeAngles, workDeg) || planHeadingOk(el.domain, d, pipeAngles, workDeg, joinedFramesDeg(joinedFacings(elements, el), pipeAngles, workDeg)))))) {
    const steps = pipeAngles ? planStepsFor(pipeAngles) : [45];
    const plan = el.domain === "duct" ? "level" : steps.length === 1 && steps[0] === 45 ? "level and square to the plan or to what it joins (or at 45°)" : `level and at a multiple of ${turnAnglesWords(steps)} in plan or from what it joins`;
    issues.push({ code: "unsupported_geometry", message: `${runLabel(elements, el)} isn't ${plan}, straight up and down, or at a ${turnAnglesWords(slopeAngles.length > 0 ? slopeAngles : [45])} slope; routing supports those only`, elementIds: [el.id] });
  }
  const len = segmentLength3(el);
  const shortest = shortestStraightMm(settings, el.size);
  if (len < shortest - 1e-3) {
    issues.push({ code: "min_straight_length", message: `${runLabel(elements, el)} would be ${lengthText(len, unitSystemOf(settings))} long, shorter than the ${lengthText(shortest, unitSystemOf(settings), { round: "up" })} minimum straight piece`, elementIds: [el.id] });
  }
  for (const [port, link] of [["start", el.links.start], ["end", el.links.end]] as const) if (link) linkIssues(elements, el, port, link, settings.connectorToleranceMm, issues, unitSystemOf(settings));
  if (el.domain === "pipe" && !el.flex && len >= shortest - 1e-3 && (el.links.start || el.links.end)) {
    // End fittings may need more than the nominal straight minimum, even on a long pipe.
    const piece = straightPiece(elements, el);
    if (piece.lengthMm < -0.5) {
      issues.push({ code: "min_straight_length", message: `${runLabel(elements, el)} would be ${lengthText(len, unitSystemOf(settings))} long, but the fittings at its ends need ${lengthText(piece.cutStart + piece.cutEnd, unitSystemOf(settings), { round: "up" })}; make it longer or choose tighter fittings`, elementIds: [el.id] });
    }
  }
  // Pipe: slope, and hosted tees / valves by their real lengths (a stack or a pitched drain hosts branches too).
  if (el.domain === "pipe") {
    pipeRoutingIssues(elements, el, settings, issues);
    for (const id of el.branches) {
      const b = elements[id];
      if (!b || b.kind !== "run_fitting" || b.host?.segmentId !== el.id) issues.push({ code: "disconnected", message: `${runLabel(elements, el)} lists a branch ${id} that isn't on it`, elementIds: [el.id] });
    }
    return;
  }
  if (el.branches.length === 0) return;
  // A level run or vertical riser takes branches along its length.
  if (!flat && !plumb) {
    issues.push({ code: "unsupported_geometry", message: `Branches can only leave a level run or a vertical riser; ${runLabel(elements, el)} is sloped`, elementIds: [el.id, ...el.branches] });
    return;
  }
  const clear = branchClearance(el.domain, settings);
  for (const id of el.branches) {
    const b = elements[id];
    if (!b || b.kind !== "run_fitting" || b.host?.segmentId !== el.id) {
      issues.push({ code: "disconnected", message: `${runLabel(elements, el)} lists a branch ${id} that isn't on it`, elementIds: [el.id] });
      continue;
    }
    if (isFaceConnection(elements, b)) {
      const opening = b.ports[0]!.size;
      // A side opening spans the diameter vertically. Check its height
      // on attachment and whenever the host is resized.
      if (!b.host.face && el.size.shape === "round" && opening.shape === "rect" && opening.height > el.size.diameter + 0.5) {
        issues.push({ code: "profile_incompatible", message: "The side opening is taller than the run diameter. Choose a shorter opening or a larger run.", elementIds: [b.id, el.id] });
      }
      const half = (b.host.face ? sizeHeight(opening) : sizeWidth(opening)) / 2;
      const cut = straightPiece(elements, el);
      if (b.host.s - half < cut.cutStart || b.host.s + half > cut.cutStart + cut.lengthMm) {
        issues.push({ code: "outside_host", message: "Keep the entire opening on the straight piece, clear of end fittings.", elementIds: [b.id, el.id] });
      }
    }
    if (b.host.s < clear.end || b.host.s > len - clear.end) {
      issues.push({ code: "outside_host", message: `${runLabel(elements, b)} would be within ${lengthText(clear.end, unitSystemOf(settings), { round: "up" })} of the end of ${runLabel(elements, el)}`, elementIds: [b.id, el.id] });
    }
  }
  // The spacing is between takeoffs on one face. Takeoffs on other faces only clash where their bodies meet (#1247).
  for (const pair of takeoffPairs(elements, el, clear.spacing)) {
    if (pair.relation === "same_face") {
      issues.push({ code: "tap_spacing", message: `Two branches would be closer than ${lengthText(clear.spacing, unitSystemOf(settings), { round: "up" })} on the same face of ${runLabel(elements, el)}`, elementIds: [pair.a, pair.b] });
    } else if (pair.bodiesOverlap) {
      issues.push({ code: "tap_spacing", message: `Two branches on neighbouring faces of ${runLabel(elements, el)} would meet at its corner; move one along the run or make one narrower`, elementIds: [pair.a, pair.b] });
    }
  }
}

function fittingIssues(elements: Elements, el: RunFitting, settings: ModelSettings, issues: RunIssue[]): void {
  const system = systemOf(elements, el, issues);
  if (!system) return;
  for (const p of el.ports) if (p.link) linkIssues(elements, el, p.id, p.link, settings.connectorToleranceMm, issues, unitSystemOf(settings));
  const orphan = orphanedFittingReason(elements, el);
  if (orphan === "dead_branch_takeoff") {
    issues.push({ code: "disconnected", message: `Orphaned ${el.label} sits on its trunk with an empty branch port`, elementIds: [el.id] });
  } else if (orphan === "fitting_only_island") {
    issues.push({ code: "disconnected", message: `Orphaned ${el.label} is only linked to other fittings with no live run segment`, elementIds: [el.id] });
  }
  const [a, b] = el.ports;
  const host = el.host ? elements[el.host.segmentId] : undefined;
  // A port link omits the host. Check it even if the fitting family is unavailable.
  if (host?.kind === "run_segment" && host.systemId !== el.systemId && isBranchTakeoff(el) && !hostedAcrossSystems(elements, el, host)) {
    issues.push({ code: "profile_incompatible", message: `${runLabel(elements, el)} cannot branch from ${runLabel(elements, host)} on another system`, elementIds: [el.id, host.id] });
  }
  if (el.family !== undefined) {
    const family = fittingFamily(el.family);
    if (!family) {
      // With no add-on for the domain here, the family is kept as stored and checked where its add-on is loaded.
      const owner = missingFittingFamilyOwnerWords(el.family, `${el.label} (${el.family}) is kept as stored and isn't checked`);
      const message = owner ?? (domainHasFamilies(el.domain) ? `${el.label} is a ${el.family}, which isn't in the fitting library` : null);
      if (message) issues.push({ code: "invalid_value", message, elementIds: [el.id] });
      return;
    }
    const sizes = el.fittingType === "accessory" && host?.kind === "run_segment" ? [host.size] : el.ports.map((p) => p.size);
    const angleDeg = el.angleDeg ?? el.host?.angleDeg;
    const why = familyMismatch(family, { fittingType: el.fittingType, domain: el.domain, sizes, systemKind: system.systemKind, ...(angleDeg !== undefined ? { angleDeg } : {}), ...(host?.kind === "run_segment" ? { main: host.size } : {}) });
    if (why) issues.push({ code: "profile_incompatible", message: why, elementIds: [el.id] });
    const bad = paramIssue(family, el.params);
    if (bad) issues.push({ code: "invalid_value", message: `${family.name}: ${bad}`, elementIds: [el.id] });
  }
  if (el.domain === "pipe") pipeRoutingIssues(elements, el, settings, issues);
  switch (el.fittingType) {
    case "accessory":
      return;
    case "elbow": {
      if (!a || !b || el.ports.length !== 2) break;
      const turn = 180 - angleBetween(a.direction, b.direction);
      // Pipe fittings are pitched for the slope of the drain they join: allow the pitch limit on top.
      if (Math.abs(turn - (el.angleDeg ?? 90)) > (el.domain === "pipe" ? PIPE_TURN_TOLERANCE_DEG : 0.5)) {
        issues.push({ code: "unsupported_geometry", message: `${el.label} turns ${turn.toFixed(0)}° but is made for ${el.angleDeg ?? 90}°; swap or reroute it`, elementIds: [el.id] });
      }
      // An elbow out of a riser that turns the duct on its width leaves it on its side (24x12 reads 12x24).
      if (!sameSize(a.size, b.size) && !sameSize(onItsSide(a.size), b.size) && !reducingElbow(el)) issues.push({ code: "profile_incompatible", message: `${el.label} changes size; that needs a transition`, elementIds: [el.id] });
      return;
    }
    case "transition": {
      if (!a || !b || el.ports.length !== 2) break;
      if (angleBetween(a.direction, b.direction) < 179.5) {
        issues.push({ code: "unsupported_geometry", message: `${el.label} has to be straight; turn with an elbow next to it`, elementIds: [el.id] });
      }
      if (sameSize(a.size, b.size)) issues.push({ code: "profile_incompatible", message: `${el.label} would join two runs of the same size; delete it instead`, elementIds: [el.id] });
      const why = transitionReason(a.size, b.size, el.family ? fittingFamily(el.family) : null);
      if (why) issues.push({ code: "profile_incompatible", message: why, elementIds: [el.id] });
      const unseated = transitionSeatIssue(elements, el, settings);
      if (unseated) issues.push({ code: "disconnected", message: unseated, elementIds: [el.id] });
      return;
    }
    case "cap":
      if (el.ports.length !== 1) break;
      return;
    case "offset": {
      if (!a || !b || el.ports.length !== 2) break;
      if (angleBetween(a.direction, b.direction) < 179.5) issues.push({ code: "unsupported_geometry", message: `${el.label}'s ends have to stay parallel`, elementIds: [el.id] });
      if (!sameSize(a.size, b.size)) issues.push({ code: "profile_incompatible", message: `${el.label} changes size; that needs a transition`, elementIds: [el.id] });
      return;
    }
    case "tap":
    case "tee":
    case "wye": {
      // One branch, or two from opposite sides of a double fitting (`hosted-double.ts`).
      const double = isDoubleBranch(el);
      const openings = el.ports.length === 1 || double;
      if (!el.host || !host || host.kind !== "run_segment" || !host.branches.includes(el.id) || !openings || !a) {
        issues.push({ code: "disconnected", message: `${el.label} isn't on a trunk`, elementIds: [el.id] });
        return;
      }
      const made = el.family ? fittingFamily(el.family) : null;
      if (made?.pipe && (el.ports.length === 2) !== (made.pipe.doubleOf !== undefined)) {
        issues.push({
          code: "profile_incompatible",
          message: el.ports.length === 2 ? `${el.label} takes one branch, but two leave the run here; it has to be a double fitting` : `${el.label} takes branches from both sides, but only one leaves the run here; it has to be a single fitting`,
          elementIds: [el.id],
        });
      }
      const rules = systemRules(system.systemKind);
      for (const p of el.ports) {
        const on = double && p.id === OPPOSITE_BRANCH_PORT ? oppositeHostedOn(host, el.host) : el.host;
        const riserTarget = on.dir ? riserBranchFitTarget(host.size, on.dir, segmentWidthAxis(elements, host)) : null;
        const fitProblem = branchFitMessage(p.size, riserTarget?.trunk ?? host.size, riserTarget?.face ?? on.face, rules.branchMayEqualTrunk, "its", on.t);
        if (fitProblem) {
          issues.push({
            code: "profile_incompatible",
            message: fitProblem[0]!.toUpperCase() + fitProblem.slice(1),
            elementIds: [el.id, host.id],
          });
          break;
        }
      }
      return;
    }
  }
  issues.push({ code: "invalid_value", message: `${el.label} has the wrong number of openings`, elementIds: [el.id] });
}

/**
 * Why a transition's far end is not where its type puts it, or null when
 * it is. An eccentric transition keeps one side flat, so the run beyond it
 * sits off the near centreline by the centre shift (`transitionSeat`); a
 * concentric one keeps both ends on one centreline. `swap_fitting`, a route
 * and a resize put the run there; this names one that is not (a model saved
 * before they did, or an edit that left it behind).
 */
export function transitionSeatIssue(elements: Elements, el: RunFitting, settings: ModelSettings): string | null {
  const seat = transitionSeat(elements, el);
  if (!seat) return null;
  const off = len3(seat.offBy);
  if (off <= settings.connectorToleranceMm) return null;
  const units = unitSystemOf(settings);
  const name = runLabel(elements, el);
  const small = sizeLabel(seat.far.size);
  if (!seat.flat) return `${name} has both ends on one centreline, but its ${small} end is ${fineLengthText(off, units)} off it. Swap it to the same type again to bring the run beyond it back in line`;
  return `${name} keeps its ${seat.flat} side flat, so its ${small} end sits ${fineLengthText(len3(seat.shift), units)} off the ${sizeLabel(seat.near.size)} centreline, but the run joined there is ${fineLengthText(off, units)} away from that. Swap it to the same type again to move the run onto it, or make it concentric`;
}

function partLinkIssues(elements: Elements, el: PartInstance, settings: ModelSettings, issues: RunIssue[]): void {
  const type = elements[el.typeId];
  if (!type || type.kind !== "part_type") return;
  for (const [connector, link] of Object.entries(el.links ?? {})) {
    if (!partConnector(el, type, connector)) {
      issues.push({ code: "disconnected", message: `${partLabelOf(elements, el)} has no connector ${connector} any more, but a run is connected to it`, elementIds: [el.id] });
      continue;
    }
    const target = elements[link.elementId];
    if (target?.kind === "load_point") {
      // Served end to end (join_parts): a load point has no position of its own, only the joint back.
      if (target.joinedTo?.elementId !== el.id || target.joinedTo.port !== connector) issues.push({ code: "disconnected", message: `${partLabelOf(elements, el)} and ${link.elementId} disagree about their connection`, elementIds: [el.id, target.id] });
      continue;
    }
    linkIssues(elements, el, connector, link, settings.connectorToleranceMm, issues, unitSystemOf(settings));
  }
}

/** Checks for routed runs and the parts they connect to. Local: reads only the element and what it links to. */
export function routingIssues(elements: Elements, el: BimElement, settings: ModelSettings, issues: RunIssue[]): void {
  switch (el.kind) {
    case "run_segment":
      segmentIssues(elements, el, settings, issues);
      return;
    case "run_fitting":
      fittingIssues(elements, el, settings, issues);
      return;
    case "part":
      if (el.links) partLinkIssues(elements, el, settings, issues);
      return;
    default:
      return;
  }
}

/** Elements whose routing checks can change when `el` changes: what it links to, its host and its branches. */
export function routingNeighbours(el: BimElement | undefined): ElementId[] {
  if (!el) return [];
  const out: ElementId[] = [];
  if (el.kind === "run_segment") {
    if (el.links.start) out.push(el.links.start.elementId);
    if (el.links.end) out.push(el.links.end.elementId);
    out.push(...el.branches);
  } else if (el.kind === "run_fitting") {
    for (const p of el.ports) if (p.link) out.push(p.link.elementId);
    if (el.host) out.push(el.host.segmentId);
  } else if (el.kind === "part") {
    for (const link of Object.values(el.links ?? {})) out.push(link.elementId);
  } else if (el.kind === "load_point" && el.joinedTo) {
    out.push(el.joinedTo.elementId);
  }
  return out;
}

/** An elbow whose family is made with unequal ends (`FittingFamily.reducing`) may change size as it turns. */
function reducingElbow(el: RunFitting): boolean {
  return el.family !== undefined && fittingFamily(el.family)?.reducing === true;
}
