import { clipPolygonToConvex, convexHullCcw, fineLengthText, assignedMaterialId, isAnalyticalStandIn, lengthText, signedPolygonArea, unitSystemOf, type UnitSystem } from "@permitzip/bim-kernel";
import type { BimElement } from "@permitzip/bim-kernel/types";
import { deepestOverlap, distance, effectiveRuleParams, engagedInterval, frameBox, framePoint, frameStations, growAabb, memberFrame, penetration, solidInWallOpening, stationRange, type BodyRecord, type Convex, type MemberAxis, type MemberFrame, type MemberRanges, type MissedWallOpening, type RuleContext, type RuleDef } from "@permitzip/bim-pack/runtime";
import { memberSectionOf, steelSectionOf, type FrameSupportColumn } from "./frame";
import { beamEndColumn, BEARING_SLACK_MM } from "./load-path";
import { STRUCTURAL_MATERIAL } from "./materials";
import { isPrecastSection } from "./sections";

/**
 * Structure against structure (#1226): the coordination check's clash rules
 * start only from services, so two members overlapping were never reported,
 * and nothing measured how far a beam end sits on what carries it.
 *
 * - `struct.member_clash`: beams, columns and walls whose solids overlap
 *   deeper than the clash tolerance away from a joint, and a beam that rises
 *   above the top of a slab it crosses.
 * - `struct.bearing_length`: each beam end seated on a support (the support's
 *   solid directly under the member's bottom face, within a seat gap for a
 *   bearing pad), measured along the member and compared with the larger of
 *   the clear span / 180 and 3 in. (ACI 318-19 §16.2.6.2 and Table 16.2.6.2:
 *   minimum bearing for beams and stemmed members such as double tees); and a
 *   beam end that stops short of the column the load path counts under it.
 * - `struct.beam_end_unsupported`: a beam end with no verified support (no seat,
 *   no member it frames into, no column under it). A warning under its own
 *   id, never the bearing rule's: the end may be a cantilever, and a person
 *   who accepts that warning must not also hide a later short seat there.
 *   Both rules read one measurement per beam per check run, made with
 *   struct.bearing_length's seat settings.
 *
 * Members whose phases never overlap (an existing wall demolished in the
 * phase that builds the new framing) never clash: the kernel's
 * `phasesCoexist`, the same test the services' clash rules use.
 *
 * Joints are read from geometry, never from names. An overlap is a joint when
 * it reaches one end of either member along that member's axis: a beam seated
 * on or framed into a column, beam, ledge or wall; a column standing on a
 * beam or carrying one over its top; a wall ending in a column; a continuous
 * beam over a column or wall. A beam embedded in a slab from below (a slab
 * cast over or resting on its beams) and a column or wall passing through a
 * slab are not clashes. Nor is a beam or column whose solid, inside the
 * wall's thickness, lies wholly in an opening nothing fills in that wall (a
 * girder through a beam pocket, a column standing in one): the services'
 * clash rules read the same `solidInWallOpening`. One that clips the
 * pocket's rim still clashes, and the finding says the opening is too small
 * or off-centre. The seat a beam end finds on the wall below a pocket's sill
 * is unchanged: the bearing rules read the wall's solid. The measuring (`memberFrame`, `engagedInterval`) is
 * trade-neutral lint geometry; which engagement is a joint and what seat is
 * enough is this add-on's policy, in typed rule parameters.
 */

export const MEMBER_CLASH_RULE_ID = "struct.member_clash";
export const BEARING_LENGTH_RULE_ID = "struct.bearing_length";
export const BEAM_END_UNSUPPORTED_RULE_ID = "struct.beam_end_unsupported";

const MM_PER_IN = 25.4;
const MM_PER_FT = 304.8;
/** Overlap below this is contact, not engagement (numerical noise on touching faces). */
const EPS_MM = 0.05;
/** A probe stops this short of a member's end face, so a face that only butts the end is not read as a seat. */
const END_INSET_MM = 1;

type MemberKind = "beam" | "column" | "wall" | "slab";

interface Member {
  readonly id: string;
  readonly kind: MemberKind;
  readonly body: BodyRecord;
  readonly pieces: readonly Convex[];
  /** Null for a slab: a plate, not a member with ends. */
  readonly frame: MemberFrame | null;
  /** The axes whose ends are joints: along a beam or column; along a wall and up it. */
  readonly endAxes: readonly MemberAxis[];
}

const ft = (mm: number) => Math.round((mm / MM_PER_FT) * 10) / 10;

/** A member by its mark when it has one (DT-2, IT-1), else as the lint names it. */
export function nameOf(ctx: RuleContext, id: string): string {
  const el = ctx.model.elements[id] as { readonly values?: Readonly<Record<string, unknown>> } | undefined;
  const mark = el?.values?.["mark"];
  return typeof mark === "string" && mark.trim() ? mark.trim() : ctx.name(id);
}
const clip = (s: string, n = 160) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

function memberKind(el: BimElement | undefined): MemberKind | null {
  return el?.kind === "beam" || el?.kind === "column" || el?.kind === "wall" || el?.kind === "slab" ? el.kind : null;
}

/** The member a structural element is, read once per check run. */
function memberOf(ctx: RuleContext, id: string): Member | null {
  const cache = ctx.once("struct.members", () => new Map<string, Member | null>());
  if (cache.has(id)) return cache.get(id) ?? null;
  const el = ctx.model.elements[id];
  const kind = memberKind(el);
  // A linked wall or slab copied for analysis provides no physical obstacle or beam seat.
  const body = kind && !isAnalyticalStandIn(el) ? ctx.body(id) : undefined;
  let member: Member | null = null;
  if (el && kind && body) {
    const pieces = body.pieces();
    let frame: MemberFrame | null = null;
    let endAxes: readonly MemberAxis[] = [0];
    if (el.kind === "beam") {
      const p = el.placement?.kind === "line" ? el.placement : null;
      const rise = p ? p.endOffsetMm - p.startOffsetMm : 0;
      frame = memberFrame(pieces, { x: el.end.x - el.start.x, y: el.end.y - el.start.y, z: rise }, undefined, (p?.rollDeg ?? 0) % 360 !== 0 ? "rolled" : "plumb");
    } else if (el.kind === "column") {
      const deg = el.placement?.kind === "point" ? (el.placement.rotationDeg ?? 0) : 0;
      const r = (deg * Math.PI) / 180;
      frame = memberFrame(pieces, { x: 0, y: 0, z: 1 }, { x: Math.cos(r), y: Math.sin(r), z: 0 });
    } else if (el.kind === "wall") {
      frame = memberFrame(pieces, { x: el.end.x - el.start.x, y: el.end.y - el.start.y, z: 0 });
      endAxes = [0, 2];
    }
    if (pieces.length > 0 && (frame || kind === "slab")) member = { id, kind, body, pieces, frame, endAxes };
  }
  cache.set(id, member);
  return member;
}

/** Bodies whose height is assumed from different level names can't be compared. */
const comparable = (a: BodyRecord, b: BodyRecord) => a.layer === null || b.layer === null || a.layer === b.layer;

function deepest(a: readonly Convex[], b: readonly Convex[]): number {
  let best = -Infinity;
  for (const p of a) {
    const s = deepestOverlap(p, b);
    if (s > best) best = s;
  }
  return best;
}

/** True when the overlap with `other` reaches exactly one end of `m` along one of its end axes: a joint at that end. */
function jointAtEnd(m: Member, other: Member, endZoneMm: number): boolean {
  if (!m.frame) return false;
  for (const axis of m.endAxes) {
    const [lo, hi] = m.frame.ranges[axis];
    // The other solid can only reach an end it comes near.
    const [olo, ohi] = stationRange(m.frame, axis, other.pieces);
    if (olo > lo + endZoneMm && ohi < hi - endZoneMm) continue;
    // Two separating-axis tests, not the whole interval: does the overlap reach into each end's zone?
    const zone = Math.max(endZoneMm, EPS_MM);
    const atLo = olo <= lo + endZoneMm && deepestOverlap(frameBox(m.frame, withRange(m.frame, axis, lo, lo + zone)), other.pieces) > EPS_MM;
    const atHi = ohi >= hi - endZoneMm && deepestOverlap(frameBox(m.frame, withRange(m.frame, axis, hi - zone, hi)), other.pieces) > EPS_MM;
    if (atLo !== atHi) return true;
  }
  return false;
}

/** The slab's pieces lifted to start `liftMm` above its top: what a beam must not reach into. */
function aboveSlab(slab: Member, liftMm: number): Convex[] {
  const top = slab.body.box.max.z;
  return slab.pieces.map((piece) => ({
    ...piece,
    points: piece.points.map((q) => ({ x: q.x, y: q.y, z: q.z >= top - 1e-6 ? top + 100_000 : top + liftMm })),
  }));
}

type PairVerdict =
  /** `missed`: the wall opening the member crosses the wall at but does not fit. */
  | { readonly kind: "through"; readonly depthMm: number; readonly missed?: MissedWallOpening }
  | { readonly kind: "above_slab"; readonly beamId: string; readonly slabId: string; readonly riseMm: number }
  | null;

/** Whether two members clash, measured once per pair per check run, the same from either side. */
function pairVerdict(ctx: RuleContext, a: Member, b: Member, tolMm: number, endZoneMm: number, checkSlabs: boolean): PairVerdict {
  const cache = ctx.once("struct.member_pairs", () => new Map<string, PairVerdict>());
  const key = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  const verdict = measurePair(ctx, a, b, tolMm, endZoneMm, checkSlabs);
  cache.set(key, verdict);
  return verdict;
}

function measurePair(ctx: RuleContext, a: Member, b: Member, tolMm: number, endZoneMm: number, checkSlabs: boolean): PairVerdict {
  if (a.kind === "wall" && b.kind === "wall") return null; // wall junction rules own these
  if (a.kind === "slab" || b.kind === "slab") {
    const [beam, slab] = a.kind === "slab" ? [b, a] : [a, b];
    // A column or wall through a slab, and slab against slab, are not member clashes.
    if (!checkSlabs || beam.kind !== "beam" || slab.kind !== "slab") return null;
    if (deepest(beam.pieces, slab.pieces) <= tolMm) return null;
    // Embedded from below is a slab resting on or cast over its beam. Rising through the top is not.
    if (deepest(beam.pieces, aboveSlab(slab, tolMm)) <= EPS_MM) return null;
    return { kind: "above_slab", beamId: beam.id, slabId: slab.id, riseMm: beam.body.box.max.z - slab.body.box.max.z };
  }
  const depthMm = deepest(a.pieces, b.pieces);
  if (depthMm <= tolMm) return null;
  if (jointAtEnd(a, b, endZoneMm) || jointAtEnd(b, a, endZoneMm)) return null;
  if (a.kind !== "wall" && b.kind !== "wall") return { kind: "through", depthMm };
  // A beam or column through an opening nothing fills (a beam pocket) never meets the wall's material.
  const [wall, member] = a.kind === "wall" ? [a, b] : [b, a];
  const wallEl = ctx.model.elements[wall.id];
  const memberEl = ctx.model.elements[member.id];
  const opening = wallEl?.kind === "wall" && memberEl ? solidInWallOpening(ctx.model, member.pieces, wallEl, wall.body.box, memberEl) : null;
  if (opening && "fit" in opening) return null;
  return opening ? { kind: "through", depthMm, missed: opening.missed } : { kind: "through", depthMm };
}

/** A short length as a detailer says it (3", 3.875", 76 mm), to a sixteenth of an inch or a millimetre (`up` for a requirement); feet and inches past a foot. */
function depthText(mm: number, units: UnitSystem, round: "nearest" | "up" = "nearest"): string {
  if (mm >= MM_PER_FT) return lengthText(mm, units, { round });
  const step = units === "imperial" ? MM_PER_IN / 16 : 1;
  const n = mm / step;
  return fineLengthText((round === "up" ? Math.ceil(n - 1e-6) : Math.round(n)) * step, units);
}

function markerOf(a: BodyRecord, b: BodyRecord): { x: number; y: number; z: number } {
  const mid = (lo0: number, hi0: number, lo1: number, hi1: number) => (Math.max(lo0, lo1) + Math.min(hi0, hi1)) / 2;
  return { x: mid(a.box.min.x, a.box.max.x, b.box.min.x, b.box.max.x), y: mid(a.box.min.y, a.box.max.y, b.box.min.y, b.box.max.y), z: mid(a.box.min.z, a.box.max.z, b.box.min.z, b.box.max.z) };
}

const numberParam = (ctx: RuleContext, key: string, fallback: number): number => {
  const v = ctx.params[key];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
};
const boolParam = (ctx: RuleContext, key: string, fallback: boolean): boolean => {
  const v = ctx.params[key];
  return typeof v === "boolean" ? v : fallback;
};

function runMemberClash(ctx: RuleContext, el: BimElement): void {
  if (el.kind !== "beam" && el.kind !== "column") return;
  const me = memberOf(ctx, el.id);
  if (!me) return;
  const tolMm = ctx.config.tolerance_in * MM_PER_IN;
  const endZoneMm = numberParam(ctx, "end_zone_in", 1) * MM_PER_IN;
  const checkSlabs = boolParam(ctx, "check_slabs", true);
  const units = unitSystemOf(ctx.model);
  for (const near of ctx.obstaclesNear(me.body.box)) {
    const otherId = near.elementId;
    if (!otherId || otherId === el.id || !comparable(me.body, near)) continue;
    const other = memberOf(ctx, otherId);
    // Joined by design, or never standing together (one demolished before the other is built).
    if (!other || ctx.joined(el.id, otherId) || !ctx.coexists(el.id, otherId)) continue;
    const verdict = pairVerdict(ctx, me, other, tolMm, endZoneMm, checkSlabs);
    if (!verdict) continue;
    const c = markerOf(me.body, other.body);
    const at = { level: ctx.levelNameOf(el), x_ft: ft(c.x), y_ft: ft(c.y), z_ft: ft(c.z) };
    if (verdict.kind === "above_slab") {
      const beam = nameOf(ctx, verdict.beamId);
      const rise = depthText(verdict.riseMm, units);
      ctx.emit({
        rule: MEMBER_CLASH_RULE_ID, severity: "error", elementIds: [verdict.beamId, verdict.slabId], at,
        message: clip(`${beam} rises ${rise} above the top of ${nameOf(ctx, verdict.slabId)}`),
        fix: { tool: "bim_run_script", hint: clip(`lower ${beam} by at least ${lengthText(verdict.riseMm, units, { round: "up" })}, or set the slab on top of it`, 120) },
      });
      continue;
    }
    // Worded the same from either side, so the finding is one finding.
    const [first, second] = el.id < otherId ? [el.id, otherId] : [otherId, el.id];
    const depth = depthText(verdict.depthMm, units);
    if (verdict.missed) {
      const missed = openingMiss(ctx, verdict.missed, el.id, units);
      ctx.emit({
        rule: MEMBER_CLASH_RULE_ID, severity: "error", elementIds: [first, second], at,
        message: clip(`${nameOf(ctx, first)} and ${nameOf(ctx, second)} overlap ${depth}: ${missed.why}`),
        fix: { tool: "bim_run_script", hint: clip(missed.hint, 120) },
      });
      continue;
    }
    ctx.emit({
      rule: MEMBER_CLASH_RULE_ID, severity: "error", elementIds: [first, second], at,
      message: clip(`${nameOf(ctx, first)} and ${nameOf(ctx, second)} overlap ${depth}, away from either one's end: not a joint`),
      fix: { tool: "bim_run_script", hint: clip(`move one by at least ${lengthText(verdict.depthMm + tolMm, units, { round: "up" })}, or end it at the other (a seat or a framed end)`, 120) },
    });
  }
}

/** Why a member through a wall misses the opening there, and how to fix it: the services' clash wording for the same miss. */
function openingMiss(ctx: RuleContext, missed: MissedWallOpening, memberId: string, units: UnitSystem): { readonly why: string; readonly hint: string } {
  const opening = nameOf(ctx, missed.void.elementId);
  const member = nameOf(ctx, memberId);
  const len = (mm: number) => lengthText(mm, units, { round: "up" });
  if (missed.profileMismatch) {
    return { why: `${opening} does not clear ${member}'s section even when centred`, hint: `reshape ${opening} to clear the whole section of ${member}` };
  }
  if (missed.tooSmall) {
    const size = `${len(missed.needs.width)} x ${len(missed.needs.height)}`;
    return { why: `${opening} is too small for ${member} (needs ${size} clear)`, hint: `enlarge ${opening} to at least ${size}, centred on ${member}` };
  }
  // Name only the direction it misses in: a pocket cut full height is never off in height.
  const xs = missed.void.profile.map((p) => p.x), ys = missed.void.profile.map((p) => p.y);
  const spare = { along: (Math.max(...xs) - Math.min(...xs) - missed.needs.width) / 2, up: (Math.max(...ys) - Math.min(...ys) - missed.needs.height) / 2 };
  const off = [
    ...(Math.abs(missed.off.along) > spare.along ? [`${depthText(Math.abs(missed.off.along), units)} along the wall`] : []),
    ...(Math.abs(missed.off.up) > spare.up ? [`${depthText(Math.abs(missed.off.up), units)} in height`] : []),
  ];
  const offBy = off.length ? off.join(" and ") : depthText(Math.hypot(missed.off.along, missed.off.up), units);
  return { why: `${opening} is off ${member}'s centre by ${offBy}`, hint: `re-centre ${opening} on ${member}, or move ${member} into it` };
}

/** A rolled steel beam frames into its supports with a connection; its end is not a bearing seat. */
function isRolledSteel(ctx: RuleContext, el: Extract<BimElement, { kind: "beam" }>): boolean {
  return el.classId === "struct.beam_steel" || steelSectionOf(ctx.model.elements, el) !== null;
}

/** Review basis for a short seat. A material is no evidence of a framed end. Keep measuring
 * generic steel shapes, and never let a finish override a precast section. */
function seatReview(ctx: RuleContext, el: Extract<BimElement, { kind: "beam" }>): "steel" | "type" | null {
  if (el.classId === "struct.beam_precast") return null;
  const elements = ctx.model.elements;
  // A partial script read can omit the type that supplies the section or material.
  if (el.typeId && !elements[el.typeId]) return "type";
  const section = memberSectionOf(elements, el);
  if (isPrecastSection(section)) return null;
  const material = assignedMaterialId(elements, el);
  if (section || isRolledSteel(ctx, el) || material === "steel" || material === "architecture.steel" ||
      material === STRUCTURAL_MATERIAL.steelA992 || material === STRUCTURAL_MATERIAL.steelPrimer) return "steel";
  return null;
}

/** Ranges of `f` with axis `k` set to [a, b]. */
function withRange(f: MemberFrame, k: MemberAxis, a: number, b: number): MemberRanges {
  return f.ranges.map((r, i) => (i === k ? [a, b] : r)) as unknown as MemberRanges;
}

/** Each support's station range on the probe under the beam's bottom face, when it reaches that end. */
function seatAt(f: MemberFrame, end: "start" | "end", support: Member, seatGapMm: number, endZoneMm: number): { lengthMm: number; reachMm: number } | null {
  const [lo0, hi0] = f.ranges[0];
  const [lo2] = f.ranges[2];
  const [olo, ohi] = stationRange(f, 0, support.pieces);
  if (end === "start" ? olo > lo0 + endZoneMm : ohi < hi0 - endZoneMm) return null;
  // A thin box just under the bottom face, the whole length, a hair inside the end faces and the sides.
  const probe = f.ranges.map((r, i) => (i === 0 ? [lo0 + END_INSET_MM, hi0 - END_INSET_MM] : i === 1 ? [r[0] + END_INSET_MM, r[1] - END_INSET_MM] : [lo2 - seatGapMm, lo2 + END_INSET_MM])) as unknown as MemberRanges;
  // Keep the inset when testing for a seat. A flush face alone must never count.
  const zone = Math.max(endZoneMm, 2 * END_INSET_MM);
  const [p0, p1] = probe[0];
  const zoneRanges = probe.map((r, i) => (i === 0 ? (end === "start" ? [p0, lo0 + zone] : [hi0 - zone, p1]) : r)) as unknown as MemberRanges;
  if (deepestOverlap(frameBox(f, zoneRanges), support.pieces) <= EPS_MM) return null;
  // End-zone tolerance allows a setback. Only measured contact counts as bearing,
  // while the support's inner edge (including any setback) sets the clear span.
  const contact = engagedInterval(f, 0, support.pieces, [f.ranges[0], probe[1], probe[2]]);
  if (!contact) return null;
  return { lengthMm: contact[1] - contact[0], reachMm: end === "start" ? contact[1] - lo0 : hi0 - contact[0] };
}

/**
 * A support the end frames into: it touches the end and reaches at least down to the beam's bottom. The end's region
 * stops a hair inside the member's sides, so a member that only touches its side (the next double tee, flange edge to
 * flange edge) is not one it frames into.
 */
function framedInto(f: MemberFrame, end: "start" | "end", support: Member, tolMm: number, endZoneMm: number): boolean {
  const [lo0, hi0] = f.ranges[0];
  const [lo1, hi1] = f.ranges[1];
  const along = end === "start" ? withRange(f, 0, lo0 - tolMm, lo0 + endZoneMm) : withRange(f, 0, hi0 - endZoneMm, hi0 + tolMm);
  const region = hi1 - lo1 > 2 * END_INSET_MM ? along.map((r, i) => (i === 1 ? [lo1 + END_INSET_MM, hi1 - END_INSET_MM] : r)) as unknown as MemberRanges : along;
  // The support must reach the bottom here. A distant corner on the far
  // side of a girder has a different station height under a sloping beam.
  const [bottom, top] = region[2];
  const lower = frameBox(f, [region[0], region[1], [bottom, Math.min(top, bottom + tolMm + 2 * EPS_MM)]]);
  return deepestOverlap(lower, support.pieces) > EPS_MM;
}

function gapTo(f: MemberFrame, end: "start" | "end", pieces: readonly Convex[], endZoneMm: number): number {
  const [lo0, hi0] = f.ranges[0];
  const box = frameBox(f, end === "start" ? withRange(f, 0, lo0, lo0 + endZoneMm) : withRange(f, 0, hi0 - endZoneMm, hi0));
  let best = Infinity;
  for (const p of pieces) best = Math.min(best, penetration(box, p) > 0 ? 0 : distance(box, p));
  return best;
}

/** What carries one beam end, as both bearing rules read it. */
type EndSupport =
  /** Seated on a support's solid under the member's bottom face, this long along the member. */
  | { readonly kind: "seat"; readonly supportId: string; readonly lengthMm: number; readonly reachMm: number }
  /** Framed into a member that reaches down to its bottom face. */
  | { readonly kind: "framed" }
  /** No seat and no framed end, but the load path counts a column under it, this far from it. */
  | { readonly kind: "column"; readonly columnId: string; readonly gapMm: number }
  /** A nearby structural part is a review lead only. It cannot establish a seat or carry a reaction here. */
  | { readonly kind: "none"; readonly nearbyPartId?: string };

interface BeamEnd {
  readonly end: "start" | "end";
  readonly support: EndSupport;
  readonly at: { readonly level: string; readonly x_ft: number; readonly y_ft: number; readonly z_ft: number };
}

interface BeamEnds {
  /** The member's length along its axis. */
  readonly lengthMm: number;
  readonly ends: readonly [BeamEnd, BeamEnd];
}

/** What counts as a seat: struct.bearing_length's own settings, so its sibling rule reads each end the same. */
const SEAT_PARAMS = {
  seat_gap_in: { type: "number", default: 1, unit: "in", min: 0, max: 6, description: "A support this far below the member's bottom face still counts as its seat (a bearing pad between them)." },
  end_zone_in: { type: "number", default: 1, unit: "in", min: 0, max: 12, description: "A seat must reach within this distance of the member's end to bear that end." },
  check_steel: { type: "boolean", default: false, description: "Also measure rolled steel beams (a catalogue section), which normally frame into their supports with connections rather than sit on seats." },
} as const satisfies NonNullable<RuleDef["params"]>;

const BEARING_PARAMS = {
  min_bearing_in: { type: "number", default: 3, unit: "in", min: 0, max: 24, description: "Minimum precast seat length along the member. Use 3 in. for beams and stemmed members (double tees), 2 in. for solid or hollow-core slabs. For steel, a short overlap triggers connection review (subject steel_connection:start or steel_connection:end)." },
  span_ratio: { type: "number", default: 180, unit: "ratio", min: 0, max: 1000, description: "Divide clear span by this ratio and use the larger of that length and the fixed minimum. For steel this only screens for review. It does not establish capacity. Set 0 to turn off the span test." },
  ...SEAT_PARAMS,
} as const satisfies NonNullable<RuleDef["params"]>;

interface SeatSettings {
  readonly tolMm: number;
  readonly seatGapMm: number;
  readonly endZoneMm: number;
  readonly checkSteel: boolean;
}

/** The seat settings in force on struct.bearing_length (defaults, then the firm's, the project's and the session's), whichever rule asks. */
function seatSettings(ctx: RuleContext): SeatSettings {
  const p = effectiveRuleParams({ params: SEAT_PARAMS }, ctx.config.rule_overrides?.[BEARING_LENGTH_RULE_ID]?.params);
  const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
  return {
    tolMm: ctx.config.tolerance_in * MM_PER_IN,
    seatGapMm: num(p["seat_gap_in"], 1) * MM_PER_IN,
    endZoneMm: num(p["end_zone_in"], 1) * MM_PER_IN,
    checkSteel: p["check_steel"] === true,
  };
}

/** What carries each end of a beam, measured once per check run however many rules read it. */
function beamEnds(ctx: RuleContext, el: Extract<BimElement, { kind: "beam" }>): BeamEnds | null {
  const s = seatSettings(ctx);
  const cache = ctx.once("struct.beam_ends", () => new Map<string, BeamEnds | null>());
  const key = `${el.id}|${s.tolMm}|${s.seatGapMm}|${s.endZoneMm}|${s.checkSteel}`;
  if (cache.has(key)) return cache.get(key) ?? null;
  const measured = measureBeamEnds(ctx, el, s);
  cache.set(key, measured);
  return measured;
}

/** Intersect the seat zone with structural part solids in the member's own
 * frame. A rotated part's world box can cover a completely empty corner.
 * Keep one stable reference for review. No part enters the support list. */
function nearbyFramePart(f: MemberFrame, end: "start" | "end", parts: readonly BodyRecord[], s: SeatSettings): string | undefined {
  if (!parts.length) return undefined;
  const [[lo, hi], width, [bottom]] = f.ranges;
  const zone = Math.min(hi - lo, Math.max(s.endZoneMm, END_INSET_MM));
  const probe = frameBox(f, [end === "start" ? [lo, lo + zone] : [hi - zone, hi], width, [bottom - s.seatGapMm - EPS_MM * 2, bottom + EPS_MM * 2]]);
  let found: string | undefined;
  for (const part of parts) {
    const id = part.elementId;
    if (id && (!found || id < found) && deepestOverlap(probe, part.pieces()) > EPS_MM) found = id;
  }
  return found;
}

function measureBeamEnds(ctx: RuleContext, el: Extract<BimElement, { kind: "beam" }>, s: SeatSettings): BeamEnds | null {
  const me = memberOf(ctx, el.id);
  const f = me?.frame;
  if (!me || !f) return null;
  const measureSeats = s.checkSteel || !isRolledSteel(ctx, el);
  const supports: Member[] = [];
  const frameParts: BodyRecord[] = [];
  // This measurement can be requested by either rule first. Use the same
  // session/firm/project settings in both, without changing a body's role.
  const candidates = ctx.once("struct.beam_end_candidate_parts", () => {
    const ids = ctx.config.rule_overrides?.[BEAM_END_UNSUPPORTED_RULE_ID]?.params?.["candidate_part_ids"];
    return new Set<string>(Array.isArray(ids) ? ids : []);
  });
  for (const near of ctx.obstaclesNear(growAabb(me.body.box, s.seatGapMm + s.tolMm))) {
    const id = near.elementId;
    if (!id || id === el.id || !comparable(me.body, near)) continue;
    const item = ctx.model.elements[id];
    if (item?.kind === "part") {
      const type = candidates.has(id) ? ctx.model.elements[item.typeId] : undefined;
      if ((near.kind === "structure" || (type?.kind === "part_type" && type.definition.category === "generic")) && ctx.coexists(el.id, id)) frameParts.push(near);
      continue;
    }
    const m = memberOf(ctx, id);
    if (m && m.kind !== "slab") supports.push(m);
  }
  const [lo0, hi0] = f.ranges[0];
  const level = ctx.levelNameOf(el);
  const endOf = (end: "start" | "end"): BeamEnd => {
    const mark = framePoint(f, end === "start" ? lo0 : hi0, (f.ranges[1][0] + f.ranges[1][1]) / 2, f.ranges[2][0]);
    const at = { level, x_ft: ft(mark.x), y_ft: ft(mark.y), z_ft: ft(mark.z) };
    let seat: { supportId: string; lengthMm: number; reachMm: number } | null = null;
    if (measureSeats) {
      for (const support of supports) {
        const contact = seatAt(f, end, support, s.seatGapMm, s.endZoneMm);
        if (contact && (!seat || contact.lengthMm > seat.lengthMm)) seat = { supportId: support.id, ...contact };
      }
    }
    if (seat) return { end, at, support: { kind: "seat", ...seat } };
    if (supports.some((support) => framedInto(f, end, support, s.tolMm, s.endZoneMm))) return { end, at, support: { kind: "framed" } };
    const column = beamEndColumn(ctx.model, el.id, end);
    if (!column) {
      const nearbyPartId = nearbyFramePart(f, end, frameParts, s);
      return { end, at, support: nearbyPartId ? { kind: "none", nearbyPartId } : { kind: "none" } };
    }
    const columnMember = memberOf(ctx, column.id);
    return { end, at, support: { kind: "column", columnId: column.id, gapMm: columnMember ? gapTo(f, end, columnMember.pieces, s.endZoneMm) : 0 } };
  };
  return { lengthMm: hi0 - lo0, ends: [endOf("start"), endOf("end")] };
}

function runBearingLength(ctx: RuleContext, el: BimElement): void {
  if (el.kind !== "beam") return;
  const measured = beamEnds(ctx, el);
  if (!measured) return;
  const { tolMm } = seatSettings(ctx);
  const minMm = numberParam(ctx, "min_bearing_in", 3) * MM_PER_IN;
  const ratio = numberParam(ctx, "span_ratio", 180);
  const units = unitSystemOf(ctx.model);
  const reachOf = (e: BeamEnd) => (e.support.kind === "seat" ? e.support.reachMm : 0);
  const clearSpan = Math.max(0, measured.lengthMm - reachOf(measured.ends[0]) - reachOf(measured.ends[1]));
  const required = Math.max(minMm, ratio > 0 ? clearSpan / ratio : 0);
  const name = nameOf(ctx, el.id);
  for (const { end, support, at } of measured.ends) {
    if (support.kind === "seat") {
      if (support.lengthMm >= required - EPS_MM) continue;
      const review = seatReview(ctx, el);
      // Bare end keys used to cover seats, steel connections and even gaps.
      // Existing acceptances cannot tell which was reviewed. Give each a
      // separate subject so an old decision cannot silence a new condition.
      const basisId = review === "steel" ? "steel_connection" : review === "type" ? "beam_type" : "bearing_seat";
      const subject = `${basisId}:${end}`;
      const supportName = nameOf(ctx, support.supportId);
      // Bound the names, keeping the measured contact and next action visible.
      const contact = `${review ? clip(name, 24) : name} bears ${depthText(support.lengthMm, units)} on ${review ? clip(supportName, 24) : supportName} at its ${end}`;
      const threshold = depthText(required, units, "up");
      const short = lengthText(required - support.lengthMm, units, { round: "up" });
      const basis = ratio > 0 ? ` (clear span/${ratio}, at least ${depthText(minMm, units)})` : "";
      ctx.emit({
        rule: BEARING_LENGTH_RULE_ID, severity: "error", elementIds: [el.id, support.supportId], at, subject,
        message: clip(review
          ? `${contact}. Below screening threshold ${threshold}. ${review === "steel" ? "Review the steel connection." : "Verify the beam type."}`
          : `${contact}; it needs ${threshold}${basis}`),
        fix: { tool: "bim_run_script", hint: review === "steel"
          ? "Verify the steel connection and load path against its detail. The precast criterion cannot size this seat."
          : review === "type" ? "Check the beam type before changing its seat. Include element_type in reads.kinds."
          : clip(`lengthen ${name} or widen its seat by at least ${short}`, 120) },
      });
      continue;
    }
    // An end on nothing at all is struct.beam_end_unsupported's warning, under its own id.
    if (support.kind !== "column" || support.gapMm <= tolMm) continue;
    ctx.emit({
      rule: BEARING_LENGTH_RULE_ID, severity: "error", elementIds: [el.id, support.columnId], at, subject: `support_gap:${end}`,
      message: clip(`${name} stops ${depthText(support.gapMm, units)} short of ${nameOf(ctx, support.columnId)} at its ${end}: the load path counts it, but nothing carries it`),
      fix: { tool: "bim_run_script", hint: clip(`extend ${name} onto ${nameOf(ctx, support.columnId)}, or add a corbel or seat under it`, 120) },
    });
  }
}

function runBeamEndUnsupported(ctx: RuleContext, el: BimElement): void {
  if (el.kind !== "beam") return;
  const measured = beamEnds(ctx, el);
  if (!measured) return;
  const name = nameOf(ctx, el.id);
  for (const { end, support, at } of measured.ends) {
    if (support.kind !== "none") continue;
    const part = support.nearbyPartId;
    const issue = `${clip(name, 20)} has no verified support at its ${end}.`;
    ctx.emit({
      rule: BEAM_END_UNSUPPORTED_RULE_ID, severity: "warning", elementIds: [el.id], at, subject: end,
      message: part
        ? `${issue} Candidate part ${clip(nameOf(ctx, part), 20)} is near the underside. Verify the connection and load path.`
        : `${issue} Check for a missing seat, connection or cantilever.`,
      fix: { tool: "bim_run_script", hint: part
        ? "Check the connection detail and reaction capacity. Proximity alone does not establish bearing."
        : "Verify the seat or framing connection. Accept this warning only for a confirmed cantilever." },
    });
  }
}

/** Missing type data must never revive a stale section from the beam itself. */
export function beamTypeReadIssue(rule: string): NonNullable<RuleDef["partialReadIssue"]> {
  return (model, subject, scope) => {
    if (subject.kind === "beam" && subject.typeId && !model.elements[subject.typeId] && !scope.holdsAll("element_type")) {
      return `To run ${rule}, include beam type "${subject.typeId}" in reads.ids or add element_type to reads.kinds.`;
    }
    return null;
  };
}

/**
 * Only the beam's top face can carry the post here. Keep each solid separate:
 * an inverted tee's ledges are wider than its web but far below the web top.
 * On a slope the gap varies linearly, so its extrema occur at corners of the
 * actual contact patch, never on an extension past a plumb beam end.
 */
function meetsBeamTop(post: readonly Convex[], z: number, beam: readonly Convex[], f: MemberFrame, at: FrameSupportColumn["position"], slack: number, settings: SeatSettings): boolean {
  const top = f.ranges[2][1];
  return beam.some((piece) => {
    const points = piece.points.filter((q) => top - frameStations(f, q)[2] <= EPS_MM);
    if (points.length < 3) return false;
    const face = convexHullCcw(points);
    if (face.length < 3) return false;
    // Check the post centre against each edge of the actual top in plan.
    // A rotated end can lie beyond the placement line in either direction.
    for (const [i, a] of face.entries()) {
      const b = face[(i + 1) % face.length];
      if (!b) return false;
      const dx = b.x - a.x, dy = b.y - a.y;
      if (dx * (at.y - a.y) - dy * (at.x - a.x) < -slack * Math.hypot(dx, dy)) return false;
    }
    return post.some((part) => {
      const patch = clipPolygonToConvex(convexHullCcw(part.points), face);
      if (patch.length < 3 || signedPolygonArea(patch) <= EPS_MM * EPS_MM) return false;
      const gaps = patch.map(({ x, y }) => (frameStations(f, { x, y, z })[2] - top) / (f.stationAxes ?? f.axes)[2].z);
      return Math.min(...gaps) <= settings.seatGapMm + EPS_MM && Math.max(...gaps) >= -settings.tolMm - EPS_MM;
    });
  });
}

/**
 * The beams a post stands on, by name order; empty when there is none. For a column the load path finds bearing on
 * nothing: its bearings name footings and columns only, and stay as they are, since it carries no load into a beam.
 *
 * - In plan, the post's centre is on the beam or within the load path's bearing slack of it, and never past the
 *   post's own edge, so a small post clear of the beam does not count. The two outlines must also overlap in plan:
 *   a turned post off a beam's corner can be within the slack both ways and still touch no part of it.
 * - The post's base meets the beam's top within the overlap: at most struct.bearing_length's seat gap above it (a
 *   bearing pad) and the clash tolerance below it. The load path's 600 mm between bearing heights is for a beam's
 *   depth between two columns; here it would call a post a foot above a beam one that stands on it.
 * - On a sloped beam the post may be cut to the high or the low side of that overlap.
 */
export function beamsUnderPost(ctx: RuleContext, post: FrameSupportColumn): string[] {
  const body = ctx.body(post.id);
  const el = ctx.model.elements[post.id];
  if (!body || el?.kind !== "column") return [];
  const settings = seatSettings(ctx);
  const { seatGapMm, tolMm } = settings;
  const slack = Math.min(BEARING_SLACK_MM, el.size.x / 2, el.size.y / 2);
  const { position: at, baseZMm: z } = post;
  // The slack is along and across each beam, so a beam running diagonally can be up to its diagonal away in x or y.
  const far = slack * Math.SQRT2;
  const reach = { min: { x: at.x - far, y: at.y - far, z: z - seatGapMm - EPS_MM }, max: { x: at.x + far, y: at.y + far, z: z + tolMm + EPS_MM } };
  const found = new Set<string>();
  for (const near of ctx.obstaclesNear(reach)) {
    const id = near.elementId;
    const beam = id ? ctx.model.elements[id] : undefined;
    if (!id || beam?.kind !== "beam" || !comparable(body, near) || !ctx.coexists(post.id, id)) continue;
    const member = memberOf(ctx, id);
    if (!member?.frame) continue;
    const f = member.frame;
    if (meetsBeamTop(body.pieces(), z, member.pieces, f, at, slack, settings)) found.add(id);
  }
  return [...found].sort();
}

/** A partial script read must hold every member kind a seat or a clash could be with. */
function membersReadIssue(rule: string): RuleDef["partialReadIssue"] {
  const checkType = beamTypeReadIssue(rule);
  return (model, subject, scope) => {
    const missing = (["beam", "column", "wall", "slab"] as const).filter((k) => !scope.holdsAll(k));
    if (missing.length) return `To run ${rule}, include ${missing.join(", ")} in reads.kinds or set reads.all to true.`;
    return checkType(model, subject, scope);
  };
}

// Both checks read adjacent solids. Cover the entire configurable seat gap
// when a support moves, including edits that remove the previous seat.
const MEMBER_OBSTACLES = { kinds: ["beam", "column", "wall", "slab"], paddingMm: SEAT_PARAMS.seat_gap_in.max * MM_PER_IN } as const;

// The load path also associates a column by its top level, even when its
// physical top is far below a beam. A moved or deleted column can therefore
// change a gap error to a free-end warning anywhere in the edit scope.
const SUPPORT_OBSTACLES = { ...MEMBER_OBSTACLES, fullScopeOn: ["column"] } as const;

export function memberClashRule(pack: string): RuleDef {
  return {
    id: MEMBER_CLASH_RULE_ID,
    version: 1,
    pack,
    coordinationGroup: "structure",
    hardClash: true,
    pairsOnly: true,
    pairObstacles: MEMBER_OBSTACLES,
    severity: "error",
    title: "Structural members overlap away from a joint: a beam through a column, wall or another beam, or a beam rising above its slab",
    scope: "element",
    kinds: ["beam", "column"],
    params: {
      end_zone_in: { type: "number", default: 1, unit: "in", min: 0, max: 12, description: "An overlap that reaches within this distance of a member's end is a joint at that end (a seat or a framed end), not a clash." },
      check_slabs: { type: "boolean", default: true, description: "Report a beam that rises above the top of a slab it crosses. A beam embedded in a slab from below is never reported." },
    },
    limits: "The overlap depth is the check's clash tolerance (checks.clashReport `tolerance`, default 1/2 in.). A beam or column through a wall opening nothing fills (a beam pocket) meets no wall; a script sees the pocket only when its reads include opening.",
    run: runMemberClash,
  };
}

export function bearingLengthRule(pack: string): RuleDef {
  return {
    id: BEARING_LENGTH_RULE_ID,
    version: 1,
    pack,
    coordinationGroup: "structure",
    pairsOnly: true,
    pairObstacles: SUPPORT_OBSTACLES,
    severity: "error",
    title: "Beam end seated on less than its minimum bearing (ACI 318-19 16.2.6.2: clear span/180, at least 3 in. for beams and stemmed members), or stopping short of the column the load path counts under it",
    scope: "element",
    kinds: ["beam"],
    reads: ["element_type"],
    params: BEARING_PARAMS,
    limits: "The ACI criterion is for precast seats. A short overlap on a steel member calls for connection review. The threshold does not establish steel connection capacity.",
    partialReadIssue: membersReadIssue(BEARING_LENGTH_RULE_ID),
    run: runBearingLength,
  };
}

/** A beam end with no seat, no member it frames into and no column: a warning under its own id, since it may be a cantilever. */
export function beamEndUnsupportedRule(pack: string): RuleDef {
  return {
    id: BEAM_END_UNSUPPORTED_RULE_ID,
    version: 1,
    pack,
    coordinationGroup: "structure",
    pairsOnly: true,
    pairObstacles: SUPPORT_OBSTACLES,
    severity: "warning",
    title: "Beam end with no verified support. Check the seat, framing connection or cantilever",
    scope: "element",
    kinds: ["beam"],
    reads: ["element_type"],
    params: {
      candidate_part_ids: {
        type: "string_list", default: [],
        description: "Also review these generic part instance IDs at unresolved beam ends. No change to classes, clash roles, support or capacity.",
      },
    },
    limits: `What counts as a seat or a framed end is set on ${BEARING_LENGTH_RULE_ID} (seat_gap_in, end_zone_in, check_steel) with the check's clash tolerance, so both rules read each beam end alike. Include part and part_type in script reads to identify structural parts or selected generic instances near the underside. Proximity does not establish bearing or capacity.`,
    partialReadIssue: membersReadIssue(BEAM_END_UNSUPPORTED_RULE_ID),
    run: runBeamEndUnsupported,
  };
}
