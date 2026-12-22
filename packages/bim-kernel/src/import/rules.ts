import { fromSI } from "@permitzip/bim-units";
import { DEFAULT_SETTINGS, MARK_MAX_LENGTH, asElementId, asRevision } from "../types";
import { activeClassRegistry } from "../registry";
import { withPackParameters } from "../fields/pack-parameters";
import { MATERIAL_ID_KEY } from "../materials/contract";
import { materialOf } from "../materials/registry";
import { lengthText } from "../display-units";
import { MIN_WALL_MM } from "../validate";
import { GLOBAL_PARTITION } from "../partition";
import type { Beam, BimElement, Column, Component, ElementId, Level, MepSystem, Opening, ParamValue, PartInstance, PartTypeElement, Room, RunDomain, RunFitting, RunSegment, RunSize, Slab, Vec2, Wall } from "../types";
import { checkCeilingHole, checkCeilingOutline, type HoleFault } from "../ceilings/outline";
import { CEILING_HEIGHT_MAX_MM, CEILING_HOLES_MAX, CEILING_OUTLINE_MAX_POINTS, CEILING_THICKNESS_MAX_MM, type Ceiling } from "../ceilings/types";
import { FITTING_TYPES, RUN_DOMAINS, type FittingType, type HostedOn, type RunPoint, type RunPort } from "../routing/types";
import { angleBetween, dir3, dist3, dot3, hostedPoints, segmentAxis, segmentLength3, sub3 } from "../routing/geometry";
import { hasSides, onItsSide } from "../routing/orientation";
import { matchesBranchHeading, OPPOSITE_BRANCH_PORT, oppositeHostedOn } from "../routing/hosted-double";
import { branchFitsTrunk, connectorDomainOf, fittingLabel, sameSize, sizeFitsDomain, systemRules, transitionReason } from "../routing/rules";
import { convert, isUnitCode } from "@permitzip/bim-units";
import { familyMismatch, fittingFamilies, fittingFamily, resolveParams, type FittingFamily } from "../routing/fittings/library";
import { jointIssue, pipeParams } from "../routing/pipe/families";
import { isPitchedOrLevel } from "../routing/pipe/gravity";
import { isGravity, pipeDesignSchema } from "../routing/pipe/design";
import { accessoryIssue, hostedPipeIssues } from "../routing/pipe/run-checks";
import { pipeTurnAngles } from "../routing/pipe/turn-angles";
import { PIPE_TURN_TOLERANCE_DEG, type RunIssue } from "../routing/validate";
import { activeServiceRegistry } from "../services/registry";
import { BUILTIN_CONNECTOR_IDS } from "../services/builtin";
import { PART_CATEGORIES, PART_CONNECTOR_LIMIT, connectorSchema, connectorValuesSchema, orientedExtrusionFrame, primitivePlanSymbol, type ParamDef, type PartCategory, type PartConnector, type PartPrimitive, type PartTypeDefinition } from "../parts";
import type { ImportRuleContext, ImportRuleDef } from "./rule-point";
import { catalogueSectionOf } from "../elements/member-catalogue";
import { classSolidsOf } from "../kinds/class-solids-point";
import { rolledBeamLoft } from "../elements/beam-prism";
import { MESH_SEVERAL_PIECES, checkMesh, meshFileBodyOf, meshFileOf, meshFilePartModel, type MeshFileInfo } from "../part-model/mesh-file";
import { elementSolid, meshAabbCorners } from "../drawing/solids";
import { COMPONENT_HEIGHT_MAX_MM, keepsOwnHeight } from "../elements/component-box";
import { OPENING_FILL_OFFSET_KEY, openingPosition } from "../model";
import { OPENING_CUT_KEYS, OPENING_SILL_KEY, OPENING_VOID_ROW, PLAIN_OPENING_TYPES, type OpeningCutSide } from "../hosting/rows";
import { PLACEMENT_MAX_OFFSET_MM } from "../placement/geometric";
import { profileAreaMm2 } from "../placement/geometric-math";
import { wallBaseAtMm } from "../placement/surface-bind";
import { areaHolesProblem, areaRingsProblem } from "../placement/area-holes";
import { elementClass } from "../categories/element";
import { KERNEL_LINK_IMPORT_RULES } from "./links";
import { drawnWidth } from "../routing/pipe/geometry";
import { importedPipeSize } from "./pipe-size";
import { instanceParameters, instanceValues, libraryParameters, readParameters, valuesLeftNote } from "./values";
import { boxFromEvidence, matchesPartBox } from "./box-evidence";
import { DEPTH_FIELD_OPTION, OUTLINE_PROPERTY_OPTION, footingBlock, statedOutlineBlock } from "./footing-block";
import { LINKED_CURTAIN_WALL, LINKED_HOST, NO_HOST_IN_FILE, NO_WALL_HOLDS_IT, besideWall, openingMeshSpan, placeInWall } from "./host-from-shape";
import { beamOutline, columnOutline, matchesCatalogueOutline, withNamedSectionChecked } from "./member-outline";
import { holedPrism, type HoledPrism, lyingSweep, outlineArea, outlineCentre, rectangleAxis, roundPlan, shortPiece, straightPieceAxis, straightSweep, verticalPrism, pieceRun, type PieceRun, type PlanAxis, layerStack } from "./shape";
import { LYING_FRAMING, prismFromEvidence } from "./prism-evidence";
import { solidFromPiece } from "./piece-evidence";
import { unevenLayers } from "./uneven-layers";
import { selfIntersects } from "../spaces/space-geometry";
import { bodyHeightProblem, roomRings, statedHeightNotes } from "./room-import";
import { cutBody, cutFoot, cutTop, footSpan, withoutTopCuts, type CutBody } from "./wall-top";
import { FOOT_CUTS, OUTLINE_WITH_HOLES, TOP_CUTS, UNCLASSED_OPTION, type ImportExtrusion, type ImportFeature, type ImportGroup, type ImportJoin, type ImportPoint, type ImportPort, type ImportProduct, type ImportRuleResult } from "./types";

/**
 * The kernel's import rules: one per generic kind, reading only geometry and
 * the class's own recognition fields. What a product is (a fire-rated wall, a
 * supply run, a terminal) is the class's; the rule only knows the shape
 * of the kind it writes. Anything that isn't that shape is refused with the
 * reason, and stays on the linked model.
 */

const fail = (reason: string): ImportRuleResult => ({ ok: false, reason });

const nameOf = (p: ImportProduct): string => p.name?.trim() || p.tag?.trim() || p.sourceId;
const typeNameOf = (p: ImportProduct, fallback: string): string => (p.typeName?.trim() || p.objectType?.trim() || fallback).slice(0, 200);
/** To 0.1 mm; a rounded-away negative reads 0, never -0. */
const round = (n: number): number => Math.round(n * 10) / 10 + 0;

/** Keep fractional plate and grout seats through a round trip. Remove only frame arithmetic noise. */
const pointOffset = (z: number, level: Level): number => Math.round((z - level.elevationMm) * 1e6) / 1e6 + 0;

/**
 * To 0.1 mm, steadily: float noise is taken out first (to a millionth of a millimetre), so one length read through
 * differently turned frames rounds the same way every time. Plain `round` tips either side of a half on that noise:
 * 300.05 read as 300.04999999999995 gives 300, and as 300.05000000000007 gives 300.1.
 */
const steady = (n: number): number => (Math.sign(n) * Math.round(Math.round(Math.abs(n) * 1e6) / 1e5)) / 10 + 0;

/**
 * A product's tag (else its name) as the record's mark. One longer than the model keeps is shortened, and the
 * import says so with the whole value, so nothing is cut without a word.
 */
function importedMark(ctx: ImportRuleContext, p: ImportProduct): string {
  const source = p.tag?.trim() || p.name?.trim() || "";
  if (source.length <= MARK_MAX_LENGTH) return source;
  ctx.note(`A mark of ${source.length} characters is longer than the ${MARK_MAX_LENGTH} a mark keeps, so its first ${MARK_MAX_LENGTH} came in; check it against the file. The whole mark: "${source}"`);
  return source.slice(0, MARK_MAX_LENGTH);
}

function base(ctx: ImportRuleContext, p: ImportProduct, level: Level, suffix?: string) {
  const values = ctx.values(p);
  return {
    id: ctx.idFor(p.sourceId, suffix),
    version: 0,
    authoredRev: {},
    partition: ctx.partition(level),
    provenance: ctx.provenance(p),
    ...(ctx.cls.source === "builtin" ? {} : { classId: ctx.cls.id }),
    ...(Object.keys(values).length > 0 ? { values } : {}),
  };
}

/** A member or component's IFC tag and material key belong to its own editable values. */
function memberBase(ctx: ImportRuleContext, p: ImportProduct, level: Level) {
  const record = base(ctx, p, level);
  const mark = p.tag?.trim().slice(0, MARK_MAX_LENGTH);
  const materialId = p.materialId ?? materialOf(p.material)?.id;
  return mark || materialId
    ? { ...record, values: { ...record.values, ...(mark ? { mark } : {}), ...(materialId ? { [MATERIAL_ID_KEY]: materialId } : {}) } }
    : record;
}

function needLevel(ctx: ImportRuleContext, p: ImportProduct): Level | string {
  return ctx.level(p) ?? "it isn't on a storey this model has a level for";
}

/**
 * A bottom this close to its datum (a wall's to its level, a door's to its wall's base) is on it. Levels are kept to
 * 0.1 mm, so a storey whose height rounds (3054.35 mm) would otherwise put a 0.1 mm offset on every wall of that
 * storey, and a 0.1 mm sill on every door in them.
 */
const ON_DATUM_MM = 1;

/**
 * What `kernel.wall` read of a wall it brought in: the level it stands on (a door on another storey measures its sill
 * from it), and for a wall whose ends are cut at an angle its name and footprint, to compare with how it is drawn
 * once every wall is in (`importedAngledWalls`).
 */
interface WallRead {
  readonly level: Level;
  readonly angled?: AngledWall;
}

/** A wall brought in with an end that isn't square: its name, the file's footprint, and whether an end is more than one cut (stepped). */
export interface AngledWall {
  readonly label: string;
  readonly footprint: readonly Vec2[];
  readonly stepped?: boolean;
}

/** Per plan (keyed on the plan's `joinedTo` closure, as the port maps are): source wall id -> what `kernel.wall` read of it. */
const wallReads = new WeakMap<object, Map<string, WallRead>>();

function rememberWall(scope: object, sourceId: string, read: WallRead): void {
  let reads = wallReads.get(scope);
  if (!reads) wallReads.set(scope, (reads = new Map<string, WallRead>()));
  reads.set(sourceId, read);
}

/** The walls `kernel.wall` brought in with an end cut at an angle in the current plan: source id -> its name and the file's footprint. */
export function importedAngledWalls(scope: object): ReadonlyMap<string, AngledWall> {
  const out = new Map<string, AngledWall>();
  for (const [sourceId, read] of wallReads.get(scope) ?? []) if (read.angled) out.set(sourceId, read.angled);
  return out;
}

/** Why a wall written as pieces stays linked: a gap between its pieces isn't a door's or a window's. */
export const PIECES_GAP_NOT_FILLED = "it is in pieces, and a gap between them isn't filled by one door or window as wide as the gap that reaches the wall's top";

const NOT_ONE_PIECE = "it isn't one straight, upright piece";

/** What a wall may come in without, as a share of its volume: what the import counts as matching its original. */
const FEATURES_LEFT_OUT = 0.02;

/** The largest one opening or recess a wall may come in without, on its face, mm²: 0.1 m², however long the wall. */
const BIGGEST_LEFT_OUT = 100_000;

/**
 * Whether a wall can come in without the openings with no door or window in them, recesses and projections the file
 * gives it: a wall here can't hold them, so brought in it would be solid there. It can when they are small: together
 * within 2% of the wall's volume (what the import counts as matching), and no one opening or recess larger than
 * 0.1 m² on its face, so a long wall can't hide a big hole. Then `note` says what it came in without; otherwise
 * `reason` says why it stays linked.
 */
function featuresNotHeld(p: ImportProduct, axis: PlanAxis, trimmedVolume?: number, features: readonly ImportFeature[] = p.features ?? [], emptyWhy: readonly string[] = []): { reason: string } | { note: string } | null {
  if (features.length === 0) return null;
  const count = (kind: ImportFeature["kind"], one: string, many: string) => {
    const n = features.filter((f) => f.kind === kind).length;
    return n === 0 ? null : `${n} ${n === 1 ? one : many}`;
  };
  const why = [...new Set(emptyWhy)];
  const empty = count("empty", "opening with nothing in it", "openings with nothing in them");
  const listOf = (emptyText: string | null) => {
    const parts = [emptyText, count("unplaced", "opening whose fill cannot be placed", "openings whose fills cannot be placed"), count("recess", "recess", "recesses"), count("projection", "projection", "projections")]
      .filter((x): x is string => x !== null);
    return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  };
  const list = listOf(empty);
  const own = Math.min(trimmedVolume ?? Infinity, p.geometry.extrusions.reduce((sum, x) => sum + extrusionVolume(x), 0));
  const host = wallFeatureFrame(p, axis);
  let changed = 0, biggest = 0;
  for (const feature of features) {
    const { volume, face } = featureSize(feature, host);
    changed += volume;
    if (feature.kind !== "projection") biggest = Math.max(biggest, face);
  }
  if (own > 0 && changed <= FEATURES_LEFT_OUT * own && biggest <= BIGGEST_LEFT_OUT) {
    return { note: `${nameOf(p)}: came in without the file's ${list} (under 2% of its volume, none larger than 0.1 m²)` };
  }
  // Why each opening with nothing in it isn't one the wall can hold, when that is known.
  const said = listOf(empty && why.length > 0 ? `${empty} (${why.join("; ")})` : empty);
  return { reason: `the file gives it ${said}, and a wall here only holds a door, a window, or an opening that is a box cut right through it square to it, so it would come in solid there` };
}

/** The profile can turn inside the product placement. Bound every extrusion in
 * the resolved wall frame once, including any ends that extend beyond its axis. */
function wallFeatureFrame(p: ImportProduct, axis: PlanAxis): ImportProduct["placement"] {
  if (!p.placement?.bounds) return null;
  const dx = axis.end.x - axis.start.x, dy = axis.end.y - axis.start.y;
  const length = Math.hypot(dx, dy);
  if (!(length > 0)) return null;
  const xAxis = { x: dx / length, y: dy / length, z: 0 };
  const origin = { ...axis.start, z: 0 };
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  const include = (x: number, y: number, z: number) => {
    const along = (x - origin.x) * xAxis.x + (y - origin.y) * xAxis.y;
    const across = (y - origin.y) * xAxis.x - (x - origin.x) * xAxis.y;
    min.x = Math.min(min.x, along);
    max.x = Math.max(max.x, along);
    min.y = Math.min(min.y, across);
    max.y = Math.max(max.y, across);
    min.z = Math.min(min.z, z);
    max.z = Math.max(max.z, z);
  };
  for (const { base, along } of p.geometry.extrusions) {
    for (const q of base) {
      include(q.x, q.y, q.z);
      include(q.x + along.x, q.y + along.y, q.z + along.z);
    }
  }
  if (!Number.isFinite(min.x)) return null;
  return { origin, xAxis, zAxis: { x: 0, y: 0, z: 1 }, bounds: { min, max } };
}

/**
 * At most how much a feature cuts from its host or adds to it, mm³, and how much of the host's face it covers, mm²
 * (Infinity: can't be told). Measured on the box round its body along the host's axes, for a cut clipped to the
 * host's own box (an opening deeper than the wall, or running on past its end, takes no more than the wall has
 * there); the volume no more than its body's own. The face spans distance along the wall and height.
 */
function featureSize(f: ImportFeature, host: ImportProduct["placement"]): { volume: number; face: number } {
  const unknown = { volume: Infinity, face: Infinity };
  if (f.points.length === 0) return unknown;
  const own = f.volume ?? Infinity;
  if (!host?.bounds) return f.kind === "projection" ? { volume: own, face: Infinity } : unknown;
  const x = host.xAxis, z = host.zAxis;
  const y = { x: z.y * x.z - z.z * x.y, y: z.z * x.x - z.x * x.z, z: z.x * x.y - z.y * x.x };
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const q of f.points) {
    const d = { x: q.x - host.origin.x, y: q.y - host.origin.y, z: q.z - host.origin.z };
    [x, y, z].forEach((a, i) => {
      const t = d.x * a.x + d.y * a.y + d.z * a.z;
      lo[i] = Math.min(lo[i] as number, t);
      hi[i] = Math.max(hi[i] as number, t);
    });
  }
  const b = host.bounds;
  const [bLo, bHi] = [[b.min.x, b.min.y, b.min.z], [b.max.x, b.max.y, b.max.z]];
  const clip = f.kind !== "projection";
  const spans = [0, 1, 2].map((i) => Math.max(0, Math.min(hi[i] as number, clip ? (bHi[i] as number) : Infinity) - Math.max(lo[i] as number, clip ? (bLo[i] as number) : -Infinity)));
  const face = (spans[0] as number) * (spans[2] as number);
  return { volume: Math.min(own, (spans[0] as number) * (spans[1] as number) * (spans[2] as number)), face };
}

/**
 * Why a corner stub stays linked when it is also too short for the model's walls (`MIN_WALL_MM` long at least). A wall
 * that otherwise converts isn't checked here: landing sets it aside with its own reason.
 */
function tooShort(length: number): string {
  return `it is ${lengthText(length)} long, shorter than the ${lengthText(MIN_WALL_MM, undefined, { round: "up" })} shortest wall the model takes`;
}

const wall: ImportRuleDef = {
  id: "kernel.wall",
  label: "Straight walls",
  forKinds: ["wall"],
  convert(p, ctx) {
    const level = needLevel(ctx, p);
    if (typeof level === "string") return fail(level);
    const result = straightWallFrom(p, ctx, level);
    if (result.ok && ctx.depthFills) {
      const host = result.records.at(-1);
      if (host?.kind === "wall") for (const fill of ctx.depthFills) {
        const measured = measuredFill(fill, host, ctx);
        if (typeof measured === "string") return fail(measured);
        if (!measured && besideWall(host, fill)) return fail(FILL_CUT_CONFLICT);
      }
    }
    return result;
  },
};

/** Resolve both edges before deciding how much material a wall can lose. */
function straightWallFrom(p: ImportProduct, ctx: ImportRuleContext, level: Level): ImportRuleResult {
  // Planes cutting its top or its foot off: read as the solid without them, its top and foot then taken from them.
  const uncut = p.geometry.unread === TOP_CUTS || p.geometry.unread === FOOT_CUTS ? withoutTopCuts(p.geometry) : null;
  const cuts = uncut && uncut.cuts.length > 0 ? uncut.cuts : null;
  const footCuts = uncut && uncut.footCuts.length > 0 ? uncut.footCuts : null;
  const geometry = uncut?.geometry ?? p.geometry;
  // One solid; or one solid per material layer, side by side, whose footprint together is the wall's (or, when the
  // layers don't all end in the same place, nearly is).
  const layers = layerStack(geometry) ?? unevenLayers(geometry);
  const prism = layers ?? verticalPrism(geometry);
  if (!prism) {
    const run = uncut ? null : pieceRun(geometry);
    if (!run) {
      if (geometry.unread) return fail(`its shape is ${geometry.unread}`);
      // A wall written with only its axis line (or another representation that isn't a body) gives nothing to build.
      return fail(geometry.extrusions.length === 0 ? "the file gives it no body to build it from, only other representations (such as its axis line)" : NOT_ONE_PIECE);
    }
    const record = straightWall(ctx, p, level, run.start, run.end, run.thickness, run.bottom, run.top);
    if (!gapsAreOpenings(run, record, ctx.openingsIn?.(p) ?? [])) return fail(PIECES_GAP_NOT_FILLED);
    const unheld = featuresNotHeld(p, run, undefined, p.features, (p.features ?? []).filter((f) => f.kind === "empty").map(() => EMPTY_IN_PIECES));
    if (unheld && "reason" in unheld) return fail(unheld.reason);
    if (unheld) ctx.note(unheld.note);
    rememberWall(ctx.joinedTo, p.sourceId, { level, ...(run.angledFootprint ? { angled: { label: nameOf(p), footprint: run.angledFootprint } } : {}) });
    return { ok: true, records: [record] };
  }
  // A rectangle; or, read from its corners, a rectangle or a piece whose ends are cut at an angle (a mitred corner).
  // An angled end isn't kept on the wall: the model draws it again where the wall meets its neighbour, and the plan
  // says so when that doesn't come out as the file has it.
  const piece = straightPieceAxis(prism.outline);
  // Layers run along the wall: a piece shorter than its layers are thick would read across them.
  if (!piece || (layers && !alongLayers(piece.axis, layers.along))) {
    // One straight piece but for being shorter than it is thick: when it is also too short for a wall, say that.
    const stub = shortPiece(prism.outline, layers?.along);
    const stubLength = stub ? Math.hypot(stub.end.x - stub.start.x, stub.end.y - stub.start.y) : Infinity;
    if (stubLength < MIN_WALL_MM) return fail(tooShort(stubLength));
    return fail(layers && !stub ? NOT_ONE_PIECE : "its footprint isn't one straight piece of one thickness (it is curved, tapered or stepped, an end is cut sharper than 30 degrees, or it is shorter than it is thick)");
  }
  const { axis } = piece;
  const top = cuts ? cutTop(axis, prism.bottom, prism.top, cuts) : null;
  if (typeof top === "string") return fail(top);
  const foot = footCuts ? cutFoot(axis, prism.bottom, prism.top, footCuts) : null;
  if (typeof foot === "string") return fail(foot);
  const length = Math.hypot(axis.end.x - axis.start.x, axis.end.y - axis.start.y);
  const body = cutBody(length, prism.bottom, prism.top, top, foot);
  if (typeof body === "string") return fail(body);
  if (footCuts) {
    const conflict = footConflict(axis, body, ctx.openingsIn?.(p) ?? [], ctx);
    if (conflict) return fail(conflict);
  }
  const record = straightWall(ctx, p, level, axis.start, axis.end, axis.thickness, body.bottom, body.top, body.stations ?? undefined);
  let hosted: Opening[] = [];
  if (p.features?.length) {
    // Openings with nothing in them that are boxes cut right through it come in as its own openings; the rest it can't hold.
    const held = emptyOpeningsHeld(p, ctx, level, record, body);
    if ("reason" in held) return fail(held.reason);
    hosted = held.openings;
    // Compare with what is left after both cuts. An invalid profile gives no allowance.
    const face = body.stations ? profileAreaMm2(body.stations, (s) => s.top - s.base) : length * (body.top - body.bottom);
    const unheld = featuresNotHeld(p, axis, (face ?? 0) * axis.thickness, held.rest, held.why);
    if (unheld && "reason" in unheld) return fail(unheld.reason);
    if (unheld) ctx.note(unheld.note);
  }
  rememberWall(ctx.joinedTo, p.sourceId, { level, ...(piece.angled ? { angled: { label: nameOf(p), footprint: piece.outline, ...(piece.stepped ? { stepped: true } : {}) } } : {}) });
  return { ok: true, records: [record], ...(hosted.length > 0 ? { hosted } : {}) };
}

/** Why an opening with nothing in it isn't brought into a wall as an opening of its own, in words for `featuresNotHeld`. */
const EMPTY_IN_PIECES = "the file draws the wall in pieces";
const EMPTY_NOT_LEVEL = "its wall's top or foot isn't level";
const EMPTY_NO_BODY = "its body couldn't be read as straight solids";
const EMPTY_NO_ID = "it has no GlobalId";
const EMPTY_NOT_BOX = "it isn't a box square to the wall";
const EMPTY_PART_WAY = "it stops part way through the wall";
const EMPTY_MISSES = "it misses the wall";

/** Why a wall stays linked when two of its holes would overlap: the model keeps the holes in a wall apart. */
/** Why a wall stays linked when an opening with nothing in it runs its whole length. */
export const EMPTY_OPENING_WHOLE_LENGTH = "an opening with nothing in it runs the wall's whole length, so no wall, or a wall cut in two, would be left";

export const EMPTY_OPENINGS_OVERLAP = "an opening with nothing in it overlaps another opening in it, and a wall here keeps its openings apart";


/** The default sill a plain opening is drawn at when it states none (`hosting/rows.ts`). */
const PLAIN_OPENING_SILL_MM = 900;

/**
 * The openings with nothing in them (`ImportFeature` "empty") that come into a converted wall as its own openings,
 * the model's plain `opening`: each one a box cut right through the wall square to it (every corner of its body on
 * its bounding box in the wall's frame within 1 mm, all eight there, as a door's hole is read), across the whole
 * thickness. What it cuts past the wall's ends, top or foot takes nothing from the wall, so the opening is that box
 * clipped to the wall: exact. The rest (`rest`, each with `why` it isn't one) are left to `featuresNotHeld`. A wall
 * whose top or foot isn't level brings none in. Two holes that would overlap, these or a door's or a window's, keep
 * the wall linked (`reason`), as `create_hosted` refuses them.
 */
function emptyOpeningsHeld(p: ImportProduct, ctx: ImportRuleContext, level: Level, wall: Wall, body: CutBody): { openings: Opening[]; rest: ImportFeature[]; why: string[] } | { reason: string } {
  const openings: Opening[] = [];
  const rest: ImportFeature[] = [];
  const why: string[] = [];
  const leave = (f: ImportFeature, because: string) => {
    rest.push(f);
    if (f.kind === "empty") why.push(because);
  };
  const dx = wall.end.x - wall.start.x, dy = wall.end.y - wall.start.y;
  const length = Math.hypot(dx, dy);
  const ux = dx / length, uy = dy / length;
  const along = (q: ImportPoint) => (q.x - wall.start.x) * ux + (q.y - wall.start.y) * uy;
  const across = (q: ImportPoint) => -(q.x - wall.start.x) * uy + (q.y - wall.start.y) * ux;
  // The wall's base and top as the model keeps them (a bottom within 1 mm of its level is on it), world mm.
  const base = level.elevationMm + wallBaseAtMm(wall, 0);
  const top = base + wall.height;
  const holes: { a: number; b: number; lo: number; hi: number }[] = [];
  for (const f of p.features ?? []) {
    if (f.kind !== "empty") {
      rest.push(f);
      continue;
    }
    if (body.stations) { leave(f, EMPTY_NOT_LEVEL); continue; }
    if (!f.extrusions) { leave(f, EMPTY_NO_BODY); continue; }
    if (!f.sourceId) { leave(f, EMPTY_NO_ID); continue; }
    // Eight bounding corners alone don't prove that the opening removes everything inside them.
    // A hollow or rounded profile can supply just its bounds, and distinct wedges can share the same box.
    const [solid] = f.extrusions;
    if (!solid || f.extrusions.length !== 1 || solid.outerBound || solid.holes?.length || solid.circle) { leave(f, EMPTY_NOT_BOX); continue; }
    const up = solid.along;
    const box = squareBox(solid.base.flatMap((q) => [q, { x: q.x + up.x, y: q.y + up.y, z: q.z + up.z }]), along, across);
    if (!box) { leave(f, EMPTY_NOT_BOX); continue; }
    if (box.min[1] > -wall.thickness / 2 + CUT_MATCH_MM || box.max[1] < wall.thickness / 2 - CUT_MATCH_MM) { leave(f, EMPTY_PART_WAY); continue; }
    const a = Math.max(0, steady(box.min[0])), b = Math.min(length, steady(box.max[0]));
    const lo = Math.max(base, box.min[2]), hi = Math.min(top, box.max[2]);
    if (b - a < 1 || hi - lo < 1) { leave(f, EMPTY_MISSES); continue; }
    // A hole the wall's whole length would leave no wall, or two walls where the file has one.
    if (a === 0 && b === length) return { reason: EMPTY_OPENING_WHOLE_LENGTH };
    const width = round(b - a);
    // Flush with an end, it stays on it: the model refuses an opening even a hair past its wall's end.
    const offset = a === 0 ? width / 2 : b === length ? length - width / 2 : (a + b) / 2;
    const sill = Math.max(0, steady(lo - base));
    const height = round(Math.min(hi - base, wall.height) - sill);
    holes.push({ a: offset - width / 2, b: offset + width / 2, lo: sill, hi: sill + height });
    // Only a plain hole's own type, as this exporter writes it in ObjectType (`cased_opening`). Any other word (a
    // skylight, glazing) would make a hole with nothing in it read as glass.
    const word = f.objectType && PLAIN_OPENING_TYPES.includes(f.objectType) ? f.objectType : "opening";
    openings.push({
      id: ctx.idFor(f.sourceId),
      version: 0,
      authoredRev: {},
      partition: ctx.partition(level),
      provenance: ctx.provenance({ ...p, sourceId: f.sourceId }),
      kind: "opening",
      openingType: word,
      mark: (f.tag ?? "").slice(0, MARK_MAX_LENGTH),
      hostId: wall.id,
      offset,
      width,
      height,
      position: roundPlan({ x: wall.start.x + ux * offset, y: wall.start.y + uy * offset }),
      ...(sill !== PLAIN_OPENING_SILL_MM ? { values: { [OPENING_SILL_KEY]: sill } } : {}),
    });
  }
  if (openings.length === 0) return { openings, rest, why };
  // The holes the file cuts for its doors and windows, and their bodies, above the wall's base.
  const others: { a: number; b: number; lo: number; hi: number }[] = [];
  for (const o of ctx.openingsIn?.(p) ?? []) {
    const span = openingSpan(o.geometry, wall.start, ux, uy);
    const bb = o.geometry.bounds;
    if (span && bb) others.push({ a: span.from, b: span.to, lo: bb.min.z - base, hi: bb.max.z - base });
    const hole = o.filledOpening ? squareBox(o.filledOpening.points, along, across) : null;
    if (hole) others.push({ a: hole.min[0], b: hole.max[0], lo: hole.min[2] - base, hi: hole.max[2] - base });
  }
  const meet = (h: { a: number; b: number; lo: number; hi: number }, o: { a: number; b: number; lo: number; hi: number }) =>
    h.a < o.b - CUT_MATCH_MM && o.a < h.b - CUT_MATCH_MM && h.lo < o.hi - CUT_MATCH_MM && o.lo < h.hi - CUT_MATCH_MM;
  for (const [i, h] of holes.entries()) {
    if (holes.some((o, j) => j > i && meet(h, o)) || others.some((o) => meet(h, o))) return { reason: EMPTY_OPENINGS_OVERLAP };
  }
  return { openings, rest, why };
}

/**
 * The box `points` make in a wall's frame (`along`, `across`, height), when they are a box square to it: every point
 * on a corner of their bounding box within `CUT_MATCH_MM`, all eight corners there. Null for any other shape (a
 * trapezoid, one turned in plan, a sloped extrusion).
 */
function squareBox(points: readonly ImportPoint[], along: (q: ImportPoint) => number, across: (q: ImportPoint) => number): { min: [number, number, number]; max: [number, number, number] } | null {
  if (points.length < 8) return null;
  const qs = points.map((q) => [along(q), across(q), q.z] as const);
  const axes = [0, 1, 2] as const;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const q of qs) {
    for (const axis of axes) {
      min[axis] = Math.min(min[axis], q[axis]);
      max[axis] = Math.max(max[axis], q[axis]);
    }
  }
  const corners = new Set<string>();
  for (const q of qs) {
    const code = axes.map((i) => (Math.abs(q[i] - min[i]) <= CUT_MATCH_MM ? "0" : Math.abs(q[i] - max[i]) <= CUT_MATCH_MM ? "1" : "x")).join("");
    if (code.includes("x")) return null;
    corners.add(code);
  }
  return corners.size === 8 && max[0] > min[0] && max[1] > min[1] && max[2] > min[2] ? { min, max } : null;
}

/** Whether a wall's line runs the way its layers do (within about half a degree). */
function alongLayers(axis: { readonly start: Vec2; readonly end: Vec2 }, along: Vec2): boolean {
  const l = Math.hypot(axis.end.x - axis.start.x, axis.end.y - axis.start.y);
  return l > 0 && Math.abs((axis.end.x - axis.start.x) * along.x + (axis.end.y - axis.start.y) * along.y) / l > 0.99996;
}

/**
 * A straight wall record from its line, thickness and bottom and top heights in the file; `stations`, its foot and
 * top along its line where either isn't level (absolute heights), kept as its body profile.
 */
function straightWall(ctx: ImportRuleContext, p: ImportProduct, level: Level, from: Vec2, to: Vec2, thickness: number, bottom: number, top: number, stations?: readonly { readonly atMm: number; readonly base: number; readonly top: number }[]): Wall {
  const start = roundPlan(from);
  const end = roundPlan(to);
  // Where its bottom is when that isn't on its level, kept as a native wall keeps it: its line placement's two end
  // offsets (with a body profile, its foot at each end, as a wall bound to two slabs keeps it). A wall standing on
  // its level is written with no placement.
  const offsetOf = (z: number): number => {
    const offset = steady(z - level.elevationMm);
    return Math.abs(offset) >= ON_DATUM_MM ? offset : 0;
  };
  const startOffsetMm = offsetOf(stations?.[0]?.base ?? bottom);
  const endOffsetMm = offsetOf(stations?.[stations.length - 1]?.base ?? bottom);
  return {
    ...base(ctx, p, level),
    kind: "wall",
    start,
    end,
    thickness: round(thickness),
    // With a body profile, its tallest stretch, as a bound wall's.
    height: round(stations ? stations.reduce((m, s) => Math.max(m, s.top - s.base), 0) : top - bottom),
    wallType: typeNameOf(p, "Imported wall"),
    // Whole millimetres, as a bound wall's derived profile is kept.
    ...(stations ? { bodyProfile: stations.map((s) => ({ atMm: Math.round(s.atMm) || 0, baseMm: Math.round(offsetOf(s.base)) || 0, topMm: Math.round(s.top - level.elevationMm) || 0 })) } : {}),
    ...(startOffsetMm !== 0 || endOffsetMm !== 0
      ? { placement: { kind: "line" as const, levelId: level.id, start, end, startOffsetMm, endOffsetMm, lateral: "center" as const, vertical: "bottom" as const } }
      : {}),
  };
}

/**
 * Project the body along the wall, both to check a gap and to size an opening with no stated width.
 * Use the actual footprint when possible. On a turned wall one diagonal of the box can project to
 * zero, and even the whole box can include some of the frame's depth in the width.
 */
function openingSpan(geometry: ImportProduct["geometry"], start: Vec2, ux: number, uy: number): { from: number; to: number; top: number } | null {
  const b = geometry.bounds;
  if (!b) return null;
  const mesh = openingMeshSpan(geometry, start, { x: ux, y: uy });
  if (mesh) return { from: mesh.aLo, to: mesh.aHi, top: b.max.z };
  let from = Infinity;
  let to = -Infinity;
  const include = (x: number, y: number) => {
    const at = (x - start.x) * ux + (y - start.y) * uy;
    from = Math.min(from, at);
    to = Math.max(to, at);
  };
  // A frame or pair of leaves can have several solids. Project both ends of each extrusion.
  if (!geometry.unread && geometry.extrusions.length && geometry.extrusions.every((s) => !s.outerBound && s.base.length >= 3)) {
    for (const { base, along } of geometry.extrusions) {
      for (const p of base) {
        include(p.x, p.y);
        include(p.x + along.x, p.y + along.y);
      }
    }
  } else {
    include(b.min.x, b.min.y);
    include(b.max.x, b.max.y);
    include(b.min.x, b.max.y);
    include(b.max.x, b.min.y);
  }
  return { from, to, top: b.max.z };
}

/** The opening placed in a wall uses the stated width, centred on the drawn body. */
function openingExtent(p: ImportProduct, span: { readonly from: number; readonly to: number }) {
  return { offset: (span.from + span.to) / 2, width: p.overall.width ?? span.to - span.from };
}

/** Why a wall whose foot the file cuts above the bottom of a door or window in it stays linked. */
export const FOOT_CUT_OVER_OPENING = "its foot is cut above the bottom of a door or window in it";

/** Why a wall whose foot steps up or slopes where a door or window is in it stays linked. */
export const FOOT_STEPS_AT_OPENING = "its foot steps up or slopes under a door or window in it";

/**
 * A raised stretch under an opening might already be the opening cut into the body.
 * Keep that wall linked. Even a uniformly raised foot must not lift a door or window.
 */
function footConflict(axis: PlanAxis, body: CutBody, openings: readonly ImportProduct[], ctx: ImportRuleContext): string | null {
  if (openings.length === 0) return null;
  const length = Math.hypot(axis.end.x - axis.start.x, axis.end.y - axis.start.y);
  const ux = (axis.end.x - axis.start.x) / length;
  const uy = (axis.end.y - axis.start.y) / length;
  for (const opening of openings) {
    const span = openingSpan(opening.geometry, axis.start, ux, uy);
    const bottom = opening.geometry.bounds?.min.z;
    if (!span || bottom === undefined) return FOOT_CUT_OVER_OPENING;
    // A leaf can be narrower than the opening we will cut. Check both extents.
    const { offset, width } = openingExtent(opening, span);
    const from = Math.max(0, Math.min(span.from, offset - width / 2));
    const to = Math.min(length, Math.max(span.to, offset + width / 2));
    // A door wholly outside the remaining wall is refused when the opening is placed.
    if (!(to > from)) continue;
    const foot = footSpan(body, from, to);
    if (foot.highest > body.bottom + GAP_FILL_MM && to - from > 2 * GAP_FILL_MM &&
      footSpan(body, from + GAP_FILL_MM, to - GAP_FILL_MM).highest > body.bottom + GAP_FILL_MM) {
      // A continuous slope is distinct from a notch cut into the wall itself. Require a
      // separate rectangular through-hole matching the native opening, with the entire
      // sill clear of the foot. Never infer that cut from the leaf's bounds alone.
      const hole = opening.filledOpening && holeInFile(opening, ctx, axis, offset);
      const height = opening.overall.height ?? span.top - bottom;
      if (foot.stepped || foot.highest - foot.lowest <= GAP_FILL_MM || !hole ||
        hole.from < 0 || hole.to > length || foot.highest > Math.min(bottom, hole.lo) ||
        round(hole.from) !== round(offset - width / 2) || round(hole.to) !== round(offset + width / 2) ||
        round(hole.lo) !== round(bottom) || round(hole.hi) !== round(bottom + height)) return FOOT_STEPS_AT_OPENING;
    }
    if (foot.highest > bottom + GAP_FILL_MM) return FOOT_CUT_OVER_OPENING;
  }
  return null;
}

/** A door's or window's box may stop this short of covering its gap, mm. */
const GAP_FILL_MM = 1;

/**
 * Whether the gaps between a wall's pieces are its doors' and windows': as many of them in the wall as gaps, and in
 * each gap exactly one whose middle is in the gap, whose footprint (else its box) spans the gap (a frame may lap onto the pieces) and
 * whose top reaches the wall's top. The gap goes the wall's full height, so the door or window has to as well: else
 * converting would put wall above it that the file doesn't have. One the file links to no wall fills a gap only when
 * `record`, the wall as it will be stored, takes it (`placeInWall`): else the wall would come in closed over the gap
 * and the door or window would stay linked.
 */
function gapsAreOpenings(run: PieceRun, record: Wall, openings: readonly ImportProduct[]): boolean {
  if (openings.length !== run.gaps.length) return false;
  const l = Math.hypot(run.end.x - run.start.x, run.end.y - run.start.y);
  const ux = (run.end.x - run.start.x) / l;
  const uy = (run.end.y - run.start.y) / l;
  const spans: { from: number; to: number }[] = [];
  for (const o of openings) {
    if (!o.hostId && placeInWall(record, o) !== "in") return false;
    const span = openingSpan(o.geometry, run.start, ux, uy);
    if (!span || span.top < run.top - GAP_FILL_MM) return false;
    spans.push(span);
  }
  return run.gaps.every(([g0, g1]) => {
    const inGap = spans.filter((s) => (s.from + s.to) / 2 > g0 && (s.from + s.to) / 2 < g1);
    const [one] = inGap;
    return inGap.length === 1 && one !== undefined && one.from <= g0 + GAP_FILL_MM && one.to >= g1 - GAP_FILL_MM;
  });
}

const SLAB_LAYERS = "it is made of several solids that aren't layers of one footprint stacked one on the next";

/** The same loop of corners, from any corner and either way round, within 1 mm. */
function sameLoop(a: readonly Vec2[], b: readonly Vec2[]): boolean {
  const near = (p: Vec2, q: Vec2): boolean => Math.hypot(p.x - q.x, p.y - q.y) <= 1;
  const start = b.findIndex((q) => near(a[0] as Vec2, q));
  if (a.length !== b.length || start < 0) return false;
  const at = (i: number, step: number) => b[(((start + i * step) % b.length) + b.length) % b.length] as Vec2;
  return [1, -1].some((step) => a.every((p, i) => near(p, at(i, step))));
}

/**
 * A slab's solid as one footprint pushed straight up, less the holes cut right through it. Several solids are one
 * slab when they are layers of that one footprint (holes and all) stacked one on the next, with no gap: ArchiCAD
 * writes a layered floor so. Else, in words, why not.
 */
function slabPrism(geometry: ImportProduct["geometry"]): HoledPrism | string {
  const { unread, extrusions } = geometry;
  if (unread && unread !== OUTLINE_WITH_HOLES) return `its shape is ${unread}`;
  const one = holedPrism(geometry);
  if (one) return one;
  const holesUnread = "one of its holes couldn't be read (curved, or not a closed line)";
  if (extrusions.length < 2) return unread && verticalPrism({ ...geometry, unread: null }) ? holesUnread : NOT_FLAT;
  const layers = extrusions.map((x) => holedPrism({ ...geometry, extrusions: [x], unread: x.holes ? OUTLINE_WITH_HOLES : null }));
  if (layers.some((l) => !l)) return NOT_FLAT;
  // A hole that couldn't be read leaves its layer without holes: the layers then differ, or none has any.
  if (unread && layers.every((l) => l?.holes.length === 0)) return holesUnread;
  const stack = (layers as HoledPrism[]).sort((a, b) => a.bottom - b.bottom);
  const [first] = stack as [HoledPrism, ...HoledPrism[]];
  const alike = (l: HoledPrism): boolean => sameLoop(l.outline, first.outline) && l.holes.length === first.holes.length
    && l.holes.every((h) => first.holes.some((g) => sameLoop(h, g)));
  const touching = stack.every((l, i) => i === 0 || Math.abs(l.bottom - (stack[i - 1] as HoledPrism).top) <= 1);
  if (!touching || !stack.every(alike)) return SLAB_LAYERS;
  return { ...first, top: (stack[stack.length - 1] as HoledPrism).top };
}

/** A loop turned clockwise, if it isn't. */
function clockwise(loop: Vec2[]): Vec2[] {
  const twice = loop.reduce((sum, p, i) => {
    const q = loop[(i + 1) % loop.length] as Vec2;
    return sum + p.x * q.y - q.x * p.y;
  }, 0);
  return twice > 0 ? [...loop].reverse() : loop;
}

const slab: ImportRuleDef = {
  id: "kernel.slab",
  label: "Flat slabs",
  forKinds: ["slab"],
  convert(p, ctx) {
    const level = needLevel(ctx, p);
    if (typeof level === "string") return fail(level);
    const prism = slabPrism(p.geometry);
    // IfcRelVoidsElement can remove material even when the slab's own profile is complete: each opening must be a
    // hole the slab can keep, or it stays linked.
    const cut = (p.openings ?? 0) > 0 ? slabOpeningHoles(p, typeof prism === "string" ? null : prism) : [];
    if (typeof cut === "string") return fail(cut);
    if (typeof prism === "string") return fail(prism);
    const outline = prism.outline.map(roundPlan);
    // Holes cut right through it (a stair or a shaft) are the area placement's holes, clockwise, as the slab commands keep them.
    const own = prism.holes.map((h) => clockwise(h.map(roundPlan)));
    // An opening the file also draws as a hole in the slab's own outline is that hole, once.
    const holes = [...own, ...cut.filter((h) => !own.some((g) => sameLoop(h, g)))];
    const problem = areaHolesProblem(outline, holes);
    if (problem) return fail(cut.length > 0 ? `the holes its openings cut can't be kept (${problem})` : `its holes can't be kept (${problem})`);
    // Native slabs are placed by their top face. The IFC extrusion may start on
    // either face, and containment alone does not place its solid at storey height.
    const offsetMm = steady(prism.top - level.elevationMm);
    const record: Slab = {
      ...base(ctx, p, level), kind: "slab", outline, thickness: round(prism.top - prism.bottom),
      ...(offsetMm || holes.length > 0 ? { placement: { kind: "area", levelId: level.id, outline, ...(holes.length > 0 ? { holes } : {}), offsetMm, vertical: "top" } } : {}),
    };
    return { ok: true, records: [record] };
  },
};

/** Why a slab whose file cuts openings separately stays linked, when they aren't all holes it can keep. */
export const SLAB_OPENINGS_NOT_EMPTY = "the file cuts openings separately, and not all of them are openings with nothing in them, so importing the slab outline alone would fill them in";
export const SLAB_OPENING_NOT_PRISM = "an opening the file cuts through it isn't one upright solid of straight edges, which is the only hole a slab here keeps";
export const SLAB_OPENING_ROUND = "an opening the file cuts through it is round, and a slab here keeps only holes of straight edges";
export const SLAB_OPENING_TINY = "an opening the file cuts through it is under 1 mm across, too small for a slab here to keep as a hole";
export const SLAB_OPENING_PART_WAY = "an opening the file cuts into it stops part way through it, and a slab here only keeps holes right through it";

/**
 * The holes the file's openings cut right through a flat slab, as the slab keeps its holes (plan corners, rounded,
 * clockwise): each opening one upright extrusion of straight edges (a box, an L, any polygon) reaching from the
 * slab's underside to its top or past them, so its plan outline is exactly the hole. Else, in words, why the slab
 * stays linked: an opening something fills, a recess, a round or sloped opening, or one that stops part way.
 */
function slabOpeningHoles(p: ImportProduct, prism: HoledPrism | null): Vec2[][] | string {
  const empties = (p.features ?? []).filter((f) => f.kind === "empty");
  if (empties.length !== p.openings) return SLAB_OPENINGS_NOT_EMPTY;
  const holes: Vec2[][] = [];
  for (const f of empties) {
    const [solid] = f.extrusions ?? [];
    if (!solid || f.extrusions?.length !== 1) return SLAB_OPENING_NOT_PRISM;
    if (solid.circle) return SLAB_OPENING_ROUND;
    const first = solid.base[0], last = solid.base.at(-1);
    if (!first || !last || solid.base.length < 3) return SLAB_OPENING_NOT_PRISM;
    const up = solid.along;
    const rise = Math.abs(up.z);
    // Upright: straight up or down, its corners all on one level; within 1 mm over its height, as a wall is read.
    if (solid.outerBound || solid.holes?.length || !(rise > 0) || Math.hypot(up.x, up.y) > CUT_MATCH_MM || solid.base.some((q) => Math.abs(q.z - first.z) > CUT_MATCH_MM)) return SLAB_OPENING_NOT_PRISM;
    if (prism) {
      const z0 = Math.min(first.z, first.z + up.z), z1 = Math.max(first.z, first.z + up.z);
      if (z0 > prism.bottom + CUT_MATCH_MM || z1 < prism.top - CUT_MATCH_MM) return SLAB_OPENING_PART_WAY;
    }
    const ring = Math.hypot(first.x - last.x, first.y - last.y) < 1e-6 ? solid.base.slice(0, -1) : solid.base;
    // Under 1 mm across, as a wall's hole is too small to bring in; a slab has no allowance to leave it out by.
    const xs = ring.map((q) => q.x), ys = ring.map((q) => q.y);
    if (Math.max(...xs) - Math.min(...xs) < 1 || Math.max(...ys) - Math.min(...ys) < 1) return SLAB_OPENING_TINY;
    holes.push(clockwise(ring.map((q) => roundPlan({ x: q.x, y: q.y }))));
  }
  return holes;
}

/** What is wrong with an outline or a hole the commands refuse, to follow "its outline" or "one of its holes". */
const OUTLINE_FAULTS: Readonly<Record<HoleFault, string>> = {
  too_few_corners: "has fewer than 3 corners",
  not_a_number: "has a corner that isn't a number",
  crosses_itself: "crosses itself",
  too_small: "covers almost nothing (under 1 sq ft)",
  outside: "isn't inside its outline",
};

const NOT_FLAT = "it isn't flat (sloped or shaped)";

/**
 * A flat ceiling from one footprint pushed straight up, less the holes cut through it: its underside is the ceiling,
 * at its height above the level. The footprint has to be the ceiling's true outline, in straight edges, and the
 * ceiling one the ceiling commands would make; anything else stays on the linked model with the reason.
 */
const ceiling: ImportRuleDef = {
  id: "kernel.ceiling",
  label: "Flat ceilings",
  forKinds: ["ceiling"],
  convert(p, ctx) {
    const level = needLevel(ctx, p);
    if (typeof level === "string") return fail(level);
    const prism = holedPrism(p.geometry);
    if (!prism) {
      const { unread } = p.geometry;
      if (unread !== OUTLINE_WITH_HOLES) return fail(unread ? `its shape is ${unread}` : NOT_FLAT);
      // Holes are read for a ceiling, so having them is no reason: say what is wrong with the shape, or with a hole.
      return fail(verticalPrism({ ...p.geometry, unread: null }) ? "one of its holes couldn't be read (curved, or not a closed line)" : NOT_FLAT);
    }
    const [shape] = p.geometry.extrusions;
    // A ceiling is its plan outline, so a footprint read only as a size or as a sampled circle isn't one to take.
    if (shape?.circle) return fail("its outline is a circle, and a ceiling here has straight edges");
    if (shape?.outerBound) return fail("its shape is a hollow or rolled section, and only the outside edge of those is read from the file");
    // An opening cut as its own element leaves the outline whole, so the outline alone would bring the ceiling in filled.
    if ((p.openings ?? 0) > 0) return fail("it has openings cut through it, and those aren't read from the file yet");
    const drawn = prism.outline.map(roundPlan);
    if (drawn.length > CEILING_OUTLINE_MAX_POINTS) return fail(`its outline has ${drawn.length} corners, and a ceiling here takes ${CEILING_OUTLINE_MAX_POINTS} at most`);
    // The same checks the ceiling commands run, so what comes in is a ceiling they would make.
    const { outline, fault } = checkCeilingOutline(drawn);
    if (fault) return fail(`its outline ${OUTLINE_FAULTS[fault]}`);
    if (prism.holes.length > CEILING_HOLES_MAX) return fail(`it has ${prism.holes.length} holes, and a ceiling here takes ${CEILING_HOLES_MAX} at most`);
    const most = prism.holes.reduce((n, hole) => Math.max(n, hole.length), 0);
    if (most > CEILING_OUTLINE_MAX_POINTS) return fail(`one of its holes has ${most} corners, and a hole here takes ${CEILING_OUTLINE_MAX_POINTS} at most`);
    const holes: Vec2[][] = [];
    for (const cut of prism.holes) {
      const hole = checkCeilingHole(cut.map(roundPlan), outline);
      if (hole.fault === "too_small") return fail("one of its holes covers less than one square millimetre");
      if (hole.fault) return fail(`one of its holes ${OUTLINE_FAULTS[hole.fault]}`);
      holes.push(hole.outline);
    }
    const heightMm = round(prism.bottom - level.elevationMm);
    if (!(heightMm > 0)) return fail("it sits at or below the floor of its level, and a ceiling here is above it");
    if (heightMm > CEILING_HEIGHT_MAX_MM) return fail(`it is more than ${CEILING_HEIGHT_MAX_MM / 1000} m above its level, higher than a ceiling here can be`);
    // Check the source before rounding. A thickness that vanishes at model precision must
    // stay linked, since omitting the field would give a thin layer the legacy 20 mm body.
    const sourceThickness = prism.top - prism.bottom;
    if (sourceThickness > CEILING_THICKNESS_MAX_MM) return fail(`it is thicker than a ceiling may be (over ${CEILING_THICKNESS_MAX_MM / 1000} m)`);
    const thicknessMm = steady(sourceThickness);
    if (!(thicknessMm > 0)) return fail("its thickness rounds to zero at the model's precision");
    const record: Ceiling = { ...base(ctx, p, level), kind: "ceiling", levelId: level.id, outline, ...(holes.length > 0 ? { holes } : {}), form: "flat", heightMm, thicknessMm };
    return { ok: true, records: [record] };
  },
};

const room: ImportRuleDef = {
  id: "kernel.room",
  label: "Rooms",
  forKinds: ["room"],
  convert(p, ctx) {
    const level = needLevel(ctx, p);
    if (typeof level === "string") return fail(level);
    // #61: a room's shafts come back with it, as the area placement's holes, so its floor area stays net.
    const prism = holedPrism(p.geometry);
    if (!prism) {
      const { unread } = p.geometry;
      // Faces read but not one prism (a sloped or stepped ceiling, say): the importer says why in those words.
      if (unread?.startsWith("faces ")) return fail(`its shape is ${unread}, and a room here is one floor outline with upright sides to a flat ceiling`);
      // More faces than the reader searches for a prism: it may well be one, so say only what was too many.
      if (unread?.startsWith("a body of ")) return fail(`its shape is ${unread}`);
      const [only, ...rest] = p.geometry.extrusions;
      if (!unread && only && rest.length === 0 && Math.hypot(only.along.x, only.along.y, only.along.z) === 0) return fail(bodyHeightProblem(0, ctx.units) ?? "");
      return fail(unread ? `its outline is ${unread}` : "its outline couldn't be read as a floor plan");
    }
    // Its body's height and floor, from the file: never a default (`roomBody` reads them back).
    const heightMm = steady(prism.top - prism.bottom);
    const tall = bodyHeightProblem(heightMm, ctx.units);
    if (tall) return fail(tall);
    const floorOffsetMm = steady(prism.bottom - level.elevationMm);
    if (!Number.isFinite(floorOffsetMm) || Math.abs(floorOffsetMm) > PLACEMENT_MAX_OFFSET_MM) {
      return fail(`its floor offset must be within ${lengthText(PLACEMENT_MAX_OFFSET_MM, ctx.units)} of its level for a room placement`);
    }
    // Validate the rounded placement as stored. Even a closed shell can describe intersecting shafts.
    const rings = roomRings(prism.outline.map(roundPlan), prism.holes.map((h) => h.map(roundPlan)), ctx.units);
    if (!rings.ok) {
      if (rings.reason) return fail(rings.reason);
      const outline = prism.outline.map(roundPlan);
      return fail(selfIntersects(outline) ? "its outline crosses itself" : `its floor outline can't be kept (${areaRingsProblem(outline, prism.holes.map((h) => h.map(roundPlan)))})`);
    }
    const { outline, holes } = rings;
    // As with slabs, IfcRelVoidsElement cuts are separate from the prism's own profile holes.
    if ((p.openings ?? 0) > 0) return fail("the file cuts openings separately, so the room's net floor area can't be verified");
    const net = outlineArea(outline) - holes.reduce((sum, h) => sum + outlineArea(h), 0);
    if (rings.note) ctx.note(`${nameOf(p)}: ${rings.note}`);
    for (const note of statedHeightNotes(p, heightMm, ctx.units)) ctx.note(`${nameOf(p)}: ${note}`);
    // IFC allows no negative depth; read as drawn, the body runs the other way. Say so rather than pass it silently.
    if (p.geometry.extrusions.some((x) => x.negativeDepth)) ctx.note(`${nameOf(p)}: its body is extruded by a negative depth, which IFC doesn't allow; it is read as drawn, running the other way from its profile`);
    const placed = holes.length > 0 || floorOffsetMm !== 0;
    const record: Room = {
      ...base(ctx, p, level),
      kind: "room",
      number: (p.name?.trim() || p.sourceId).slice(0, 40),
      name: (p.longName?.trim() || p.name?.trim() || "Room").slice(0, 120),
      outline,
      areaSqM: Math.round((net / 1e6) * 100) / 100,
      heightMm,
      ...(placed ? { placement: { kind: "area" as const, levelId: level.id, outline, ...(holes.length > 0 ? { holes } : {}), offsetMm: floorOffsetMm, vertical: "bottom" as const } } : {}),
    };
    return { ok: true, records: [record] };
  },
};

/**
 * How a product placed at a point is turned about the vertical, and its plan size along its own axes, from the
 * file's own placement. Null when the file gives none, or one that is tilted or has no shape read from it.
 */
function uprightTurn(p: ImportProduct): { readonly rotationDeg: number; readonly size: Vec2 } | null {
  const own = p.placement;
  if (!own?.bounds || own.zAxis.z < UPRIGHT_COS) return null;
  const deg = Math.round(((Math.atan2(own.xAxis.y, own.xAxis.x) * 180) / Math.PI) * 1000) / 1000;
  const { min, max } = own.bounds;
  return { rotationDeg: ((deg % 360) + 360) % 360, size: { x: steady(max.x - min.x), y: steady(max.y - min.y) } };
}

/** A rectangular section supplies its own axes. Use the placement's turn when it agrees with those axes. */
function rectangularTurn(p: ImportProduct, outline: readonly Vec2[]): { readonly rotationDeg: number; readonly size: Vec2 } | null {
  const [a, b, c] = outline;
  if (!a || !b || !c || !rectangleAxis(outline)) return null;
  const sideAngle = Math.atan2(b.y - a.y, b.x - a.x);
  const own = p.placement;
  const ownAngle = own && own.zAxis.z >= UPRIGHT_COS ? Math.atan2(own.xAxis.y, own.xAxis.x) : 0;
  const quarter = Math.PI / 2;
  const aligned = Math.abs(Math.sin(2 * (sideAngle - ownAngle))) < 1e-6;
  const angle = aligned ? ownAngle : ((sideAngle % quarter) + quarter) % quarter;
  const firstIsX = Math.abs(Math.cos(sideAngle - angle)) > 0.5;
  const first = steady(Math.hypot(b.x - a.x, b.y - a.y));
  const second = steady(Math.hypot(c.x - b.x, c.y - b.y));
  const deg = Math.round(((angle * 180) / Math.PI) * 1000) / 1000;
  return { rotationDeg: ((deg % 360) + 360) % 360, size: firstIsX ? { x: first, y: second } : { x: second, y: first } };
}

/** An outer box alone cannot stand in for a rolled or hollow section (#923). */
function incompleteMemberSection(p: ImportProduct): boolean {
  const [only] = p.geometry.extrusions;
  return p.geometry.extrusions.length === 1 && !!(only?.outerBound || only?.holes?.length || only?.topCuts?.length);
}

/** A separate IfcRelVoidsElement cuts the member even if its own body is a complete prism. */
const MEMBER_CUT = "the file cuts openings in it separately, and a beam or column here can't have those cuts";

const CATALOGUE_MISMATCH = "its drawn section does not match the stated catalogue profile";

const column: ImportRuleDef = {
  id: "kernel.column",
  label: "Straight columns",
  forKinds: ["column"],
  convert(p, ctx) {
    const level = needLevel(ctx, p);
    if (typeof level === "string") return fail(level);
    if ((p.openings ?? 0) > 0) return fail(MEMBER_CUT);
    // Keep the inner boundary in the same frame as the outer outline.
    const hollow = (p.catalogueProfile || p.geometry.extrusions[0]?.polygonalVoid) && p.geometry.unread === OUTLINE_WITH_HOLES;
    const prism = hollow ? holedPrism(p.geometry) : verticalPrism(p.geometry);
    if (!prism) return fail(p.geometry.unread ? `its shape is ${p.geometry.unread}` : "it isn't one straight, upright piece");
    if (!hollow && incompleteMemberSection(p)) return fail("its section isn't a solid rectangle");
    const turn = hollow ? null : rectangularTurn(p, prism.outline);
    // A section that is one closed outline (an I or H) comes in with it, around the file's own point (#923).
    const own = turn ? null : columnOutline(p, uprightTurn(p)?.rotationDeg ?? 0);
    if (own && "reason" in own) return fail(own.reason);
    if (!turn && !own) return fail("its section isn't a rectangle");
    const material = p.material?.trim().slice(0, 80);
    const position = own ? own.position : roundPlan(outlineCentre(prism.outline));
    const top = p.topStoreyId ? ctx.levelForStorey?.(p.topStoreyId) : null;
    const record: Column = {
      ...memberBase(ctx, p, level),
      kind: "column",
      material: material || "unspecified",
      position,
      size: own ? own.size : turn!.size,
      ...(own && !p.catalogueProfile ? { sectionOutline: own.outline, ...(own.holes?.[0] ? { sectionHole: own.holes[0] } : {}) } : {}),
      height: round(prism.top - prism.bottom),
      placement: {
        kind: "point", levelId: level.id, position, offsetMm: pointOffset(prism.bottom, level), rotationDeg: own ? own.rotationDeg : turn!.rotationDeg,
        ...(top ? { topLevelId: top.id, topOffsetMm: pointOffset(prism.top, top) } : {}),
      },
    };
    if (p.catalogueProfile && (!own || !matchesCatalogueOutline(record, own.outline, own.holes))) return fail(CATALOGUE_MISMATCH);
    // A polygon proves the shape alone. A named hollow catalogue entry also needs its source marker.
    if (!p.catalogueProfile && catalogueSectionOf(record)?.holes?.length) return fail(CATALOGUE_MISMATCH);
    return { ok: true, records: [withNamedSectionChecked(record)] };
  },
};

/** Restore an explicitly rolled rectangular beam only when the model reproduces the file's actual sweep.
 * A missing angle never opts a generic rotated profile into conversion. */
function rolledRectangle(p: ImportProduct, ctx: ImportRuleContext, level: Level): ImportRuleResult {
  const mismatch = "its rolled placement does not match one solid rectangular sweep";
  const [body, ...extra] = p.geometry.extrusions;
  const roll = p.lineRoll;
  if (!roll || !p.lineFace || !Number.isFinite(roll.degrees) || Math.abs(roll.degrees) > 360 ||
      p.geometry.unread || p.memberAxis !== undefined || p.catalogueProfile || p.features?.length ||
      !body?.rectangle || !body.origin || body.base.length !== 4 || extra.length || incompleteMemberSection(p) ||
      body.circle || body.footCuts?.length || body.negativeDepth) return fail(mismatch);
  const { origin, along, rectangle } = body;
  const start = roundPlan(origin);
  const end = roundPlan({ x: origin.x + along.x, y: origin.y + along.y });
  const widthMm = steady(rectangle.x), depthMm = steady(rectangle.y);
  const startOffsetMm = steady(origin.z - level.elevationMm), endOffsetMm = steady(origin.z + along.z - level.elevationMm);
  if (![widthMm, depthMm].every(d => d > 0 && d <= 100_000) || Math.hypot(end.x - start.x, end.y - start.y) < 1 ||
      ![startOffsetMm, endOffsetMm].every(d => Math.abs(d) <= PLACEMENT_MAX_OFFSET_MM)) return fail(mismatch);
  const record: Beam = {
    ...memberBase(ctx, p, level), kind: "beam", start, end, widthMm, depthMm,
    sectionName: p.sectionName?.slice(0, 200) ?? typeNameOf(p, `${widthMm}×${depthMm}`),
    placement: { kind: "line", levelId: level.id, start, end, startOffsetMm, endOffsetMm,
      lateral: roll.lateral, vertical: p.lineFace, rollDeg: roll.degrees },
  };
  // Roll changes the vertical bounds without changing section depth.
  // Verify all eight corners below rather than comparing those bounds to depthMm.
  const beam = beamWithFileClass(p, ctx, record);
  if (catalogueSectionOf(beam)) return fail(mismatch);
  const context = { elements: { [level.id]: level, [beam.id]: beam }, floorMm: level.elevationMm };
  if (classSolidsOf(beam, context, activeClassRegistry(), "check")) return fail(mismatch);
  const loft = rolledBeamLoft(beam, context);
  // Rectangle profiles start at local (-width/2, -height/2), in the same order as the kernel rings.
  // Check both ends to the importer's 0.1 mm grid, including any longitudinal displacement.
  if (!loft || !body.base.every((q, i) => {
    const a = loft.r0[i], b = loft.r1[i];
    return a && b && dist3(q, a) <= 0.1 && dist3({ x: q.x + along.x, y: q.y + along.y, z: q.z + along.z }, b) <= 0.1;
  })) return fail(mismatch);
  return { ok: true, records: [beam] };
}

const beam: ImportRuleDef = {
  id: "kernel.beam",
  label: "Straight beams",
  forKinds: ["beam"],
  convert(p, ctx) {
    const level = needLevel(ctx, p);
    if (typeof level === "string") return fail(level);
    if ((p.openings ?? 0) > 0) return fail(MEMBER_CUT);
    if (p.lineRoll !== undefined) return rolledRectangle(p, ctx, level);
    if (p.memberAxis === null) return fail("the file does not verify one straight reference line without a body");
    if (p.memberAxis) {
      const { ends: [a, b], widthMm, depthMm } = p.memberAxis;
      const start = roundPlan(a);
      const end = roundPlan(b);
      if (p.geometry.unread || p.geometry.extrusions.length || p.geometry.bounds || p.catalogueProfile || p.features?.length ||
          ![a.x, a.y, a.z, b.x, b.y, b.z].every(Number.isFinite) || Math.hypot(start.x - end.x, start.y - end.y) < 1 ||
          (widthMm !== undefined && depthMm !== undefined) || [widthMm, depthMm].some((v) => v !== undefined && !(v > 0 && v <= 100_000))) {
        return fail("its reference line or incomplete section is inconsistent");
      }
      const record: Beam = {
        ...memberBase(ctx, p, level), kind: "beam", sectionName: p.sectionName?.slice(0, 200) ?? "",
        start, end, ...(widthMm !== undefined ? { widthMm } : {}), ...(depthMm !== undefined ? { depthMm } : {}),
        placement: { kind: "line", levelId: level.id, start, end, startOffsetMm: steady(a.z - level.elevationMm),
          endOffsetMm: steady(b.z - level.elevationMm), lateral: "center", vertical: p.lineFace ?? "top" },
      };
      if (catalogueSectionOf(record)) return fail("its reference line cannot verify the named section");
      return { ok: true, records: [record] };
    }
    // Pushed straight up, a beam is its plan footprint (a flat strip) when that is longer than the push: it lies along it.
    const along = straightSweep(p.geometry);
    const sweep = along && Math.abs(along.end.z - along.start.z) > 1 ? (lyingSweep(p.geometry) ?? along) : along;
    // A four-corner polygon can also be a real section in its own right.
    // Keep its frame when the file supplies the member axis and class,
    // even when the class has no catalogue entry for a rectangular bar.
    const explicit = sweep?.upright && p.statedClassId && p.lineFace && !p.catalogueProfile &&
      !p.geometry.extrusions[0]?.rectangle && Math.abs(sweep.end.z - sweep.start.z) <= 0.01;
    const own = !sweep || explicit ? beamOutline(p) : null;
    if (!own && !sweep && p.geometry.unread) return fail(`its shape is ${p.geometry.unread}`);
    if (own && "reason" in own) return fail(own.reason);
    if (p.catalogueProfile && !own) return fail(CATALOGUE_MISMATCH);
    if (own) {
      const face = p.catalogueProfile || explicit ? p.lineFace ?? "top" : "top";
      const offset = steady(own.topZ - level.elevationMm - (face === "bottom" ? own.depthMm : face === "center" ? own.depthMm / 2 : 0));
      const record: Beam = {
        ...memberBase(ctx, p, level),
        kind: "beam",
        sectionName: p.sectionName?.slice(0, 200) ?? typeNameOf(p, `${Math.round(own.widthMm)}×${Math.round(own.depthMm)}`),
        start: own.start,
        end: own.end,
        widthMm: own.widthMm,
        depthMm: own.depthMm,
        ...(p.catalogueProfile ? {} : { sectionOutline: own.outline, ...(own.hole ? { sectionHole: own.hole } : {}) }),
        placement: { kind: "line", levelId: level.id, start: own.start, end: own.end, startOffsetMm: offset, endOffsetMm: offset, lateral: "center", vertical: face },
      };
      if (p.catalogueProfile && !matchesCatalogueOutline(record, own.outline)) return fail(CATALOGUE_MISMATCH);
      return landLevelBeam(p, ctx, level, own.depthMm, withNamedSectionChecked(record));
    }
    if (incompleteMemberSection(p) || (!sweep && p.geometry.extrusions.length === 1)) return fail("its section isn't a solid rectangle or circle");
    if (!sweep) return fail("it isn't one straight piece with a constant section");
    if (Math.abs(sweep.end.z - sweep.start.z) > 1) return fail("it slopes");
    if (!sweep.upright) return fail("its section is turned about its own length");
    // The sweep runs along the middle of the section. The beam's line is the face the file says (the top when it
    // doesn't), at that face's height above the storey, so the body lands where the file has it.
    const face = p.lineFace ?? "top";
    const depth = sweep.section.shape === "round" ? sweep.section.diameter : sweep.section.height;
    const lift = face === "top" ? depth / 2 : face === "bottom" ? -depth / 2 : 0;
    const start = roundPlan(sweep.start);
    const end = roundPlan(sweep.end);
    const plain: Beam = {
      ...memberBase(ctx, p, level),
      kind: "beam",
      sectionName: p.sectionName?.slice(0, 200) ?? typeNameOf(p, sweep.section.shape === "round" ? `Ø${Math.round(sweep.section.diameter)}` : `${Math.round(sweep.section.width)}×${Math.round(sweep.section.height)}`),
      start,
      end,
      ...(sweep.section.shape === "rect" ? { widthMm: round(sweep.section.width), depthMm: round(sweep.section.height) } : {}),
      placement: {
        kind: "line",
        levelId: level.id,
        start,
        end,
        startOffsetMm: steady(sweep.start.z + lift - level.elevationMm),
        endOffsetMm: steady(sweep.end.z + lift - level.elevationMm),
        lateral: "center",
        vertical: face,
      },
    };
    return landLevelBeam(p, ctx, level, depth, plain);
  },
};

/** Resolve the stated class before verifying the section in its own orientation. */
function beamWithFileClass(p: ImportProduct, ctx: ImportRuleContext, plain: Beam): Beam {
  // A beam is only recognised as its kind's own class: a class an add-on gives it (one whose body comes from a
  // section it names) is written on it, or it lands as a plain beam. Such a class can share the plain beam's IFC
  // entity and predefined type, which other tools write for every beam, so it is written only when the file says
  // the beam is one (it names the class, or the beam carries a value only that class has, its section).
  const recognised = plain.classId === undefined ? elementClass({}, plain) : null;
  const says = (cls: string | null) => (ctx.saysClass ? ctx.saysClass(p, cls) : p.statedClassId === ctx.cls.id);
  return plain.classId === undefined && recognised !== ctx.cls.id && says(recognised) ? { ...plain, classId: ctx.cls.id } : plain;
}

/** An upright level beam has vertical bounds equal to the file's section depth. */
function landLevelBeam(p: ImportProduct, ctx: ImportRuleContext, level: Level, depth: number, plain: Beam): ImportRuleResult {
  const record = beamWithFileClass(p, ctx, plain);
  // A display placeholder cannot independently verify the depth of an imported beam.
  const drawn = drawnDepth(record, level);
  if (drawn === null) return fail("this model cannot verify its section depth");
  if (Math.abs(drawn - depth) > 1) return fail(`its section would be ${lengthText(drawn)} deep here instead of ${lengthText(depth)}`);
  return { ok: true, records: [record] };
}

/** Depth on the record's level, or null when the model has no body for comparison. */
function drawnDepth(el: BimElement, level: Level): number | null {
  const model = { modelId: "import", revision: asRevision(0), elements: { [level.id]: level, [el.id]: el }, connections: [], settings: DEFAULT_SETTINGS };
  const solid = elementSolid(model, el, level.elevationMm, "check");
  let min = Infinity;
  let max = -Infinity;
  for (const piece of solid?.pieces ?? []) for (const q of [...piece.r0, ...piece.r1]) {
    min = Math.min(min, q.z);
    max = Math.max(max, q.z);
  }
  // Catalogue profiles may supply a mesh instead of lofted rings. Compare
  // its vertical extent for these level beams, as the model views do.
  if (solid?.mesh) for (const q of meshAabbCorners(solid.mesh.positions)) {
    min = Math.min(min, q.z);
    max = Math.max(max, q.z);
  }
  return max > min ? max - min : null;
}

/** A door or window: where it sits along the wall whose opening it fills. That wall must have come in too. */
const opening: ImportRuleDef = {
  id: "kernel.opening",
  label: "Doors and windows in converted walls",
  forKinds: ["opening"],
  order: 20,
  convert(product, ctx) {
    const level = needLevel(ctx, product);
    if (typeof level === "string") return fail(level);
    // A door or window the file doesn't link to a wall goes in the one wall it sits inside (`host-from-shape.ts`).
    const found = product.hostId ? null : ctx.hostFromShape?.(product);
    // One the file puts in a curtain wall that stays linked, and no wall here holds: say it is in that curtain wall.
    const cw = product.curtainWallId && !ctx.converted(product.curtainWallId);
    const unhosted = (reason: string) => fail(cw && (reason === NO_HOST_IN_FILE || reason === NO_WALL_HOLDS_IT) ? LINKED_CURTAIN_WALL : reason);
    if (found && "reason" in found) return unhosted(found.reason);
    const p = found ? { ...product, hostId: found.sourceId } : product;
    if (!p.hostId) return unhosted(NO_HOST_IN_FILE);
    const host = ctx.converted(p.hostId);
    if (!host || host.kind !== "wall") return fail(notWallHost(ctx.product?.(p.hostId) ?? null) ?? LINKED_HOST);
    const openingType = ctx.fields.openingType;
    if (typeof openingType !== "string") return fail(`${ctx.cls.label} doesn't say what kind of opening it is`);
    const b = p.geometry.bounds;
    if (!b) return fail("its position couldn't be read");
    const dx = host.end.x - host.start.x;
    const dy = host.end.y - host.start.y;
    const length = Math.hypot(dx, dy);
    // The world box centre can shift along a turned wall when the leaves have different depths.
    // Place the opening at the midpoint of the same span that filled the gap.
    const span = openingSpan(p.geometry, host.start, dx / length, dy / length);
    if (!span) return fail("its size couldn't be read");
    const extent = openingExtent(p, span);
    const width = extent.width;
    const height = p.overall.height ?? b.max.z - b.min.z;
    if (!(width > 0) || !(height > 0)) return fail("its size couldn't be read");
    // The hole the file cuts for it, when it draws one that can hold it; one whose body the file draws a little
    // outside it goes in the hole (the hole is what the file cuts, and its stated size fits it). A hole smaller than
    // the door or window is not one the model can cut: it comes in at its own size and place, as before.
    const fileHole = holeInFile(p, ctx, host, extent.offset);
    const into = fileHole ? intoHole(fileHole, extent.offset, width, b.min.z, height) : null;
    const hole = into ? fileHole : null;
    const offset = extent.offset + (into?.along ?? 0);
    const bottom = b.min.z + (into?.up ?? 0);
    if (offset - width / 2 < -1 || offset + width / 2 > length + 1) return fail("it doesn't fit on the wall it is in");
    const plain: Opening = {
      ...base(ctx, p, level),
      kind: "opening",
      openingType,
      mark: importedMark(ctx, p),
      hostId: host.id,
      offset: round(offset),
      width: round(width),
      height: round(height),
      // Derived from the host and offset on the edit.
      position: roundPlan({ x: host.start.x + (dx / length) * offset, y: host.start.y + (dy / length) * offset }),
    };
    const sill = sillFromFile(p, ctx, bottom, host, level, plain);
    let placed = sill === null ? plain : { ...plain, values: { ...plain.values, [OPENING_SILL_KEY]: sill } };
    const depthField = ctx.options.fillDepthField;
    if (typeof depthField === "string" && product.hostId) {
      const fill = measuredFill(product, host, ctx);
      if (typeof fill === "string") return fail(fill);
      if (fill) {
        const values = { ...placed.values, [OPENING_FILL_OFFSET_KEY]: fill.across, [depthField]: fill.depth };
        placed = { ...placed, values, position: roundPlan(openingPosition(host, placed.offset, { values })) };
      }
    }
    // The hole the file cuts for it can be larger than it is (a frame, a fitting gap): cut that hole, not its own size.
    const fromFile = hole ? cutFromFile(hole, p, ctx, host, level, placed) : null;
    // The model keeps holes apart (`create_hosted` refuses one over another's), so a hole that would reach over a
    // neighbour in the same wall, its body or the hole the file cuts for it, isn't cut: it cuts its own size, as before.
    const cut = fromFile && reachesOverNeighbour(p, ctx, host, placed, fromFile.values, b.min.z + (into?.up ?? 0)) ? null : fromFile;
    if (fromFile && !cut) ctx.note(`${nameOf(p)}: the hole the file cuts for it would run into the one around another door or window in its wall, so it cuts its own size`);
    return { ok: true, records: [cut ? { ...placed, values: { ...placed.values, ...cut.values } } : placed] };
  },
};

const FILL_CUT_CONFLICT = "the file does not show a matching rectangular through-cut for its frame";

/**
 * Measure a rectangular fill in its host frame only when the source independently
 * supplies a matching through-cut. A loose frame is never proof of a wall void.
 * Project actual corners, not an axis-aligned world box around a rotated product.
 * Null leaves a schematic fill with the ordinary opening rule. A measured conflict
 * keeps both products linked so landing the wall cannot introduce a different cut.
 */
function measuredFill(p: ImportProduct, host: Wall, ctx: ImportRuleContext) {
  const [solid, ...rest] = p.geometry.extrusions;
  if (!p.filledOpening || !solid || rest.length || p.geometry.unread || solid.outerBound || solid.negativeDepth || solid.base.length > 5) return null;
  const dx = host.end.x - host.start.x, dy = host.end.y - host.start.y;
  const length = Math.hypot(dx, dy);
  const ux = dx / length, uy = dy / length;
  const corners = solid.base.flatMap(q => [q, { x: q.x + solid.along.x, y: q.y + solid.along.y, z: q.z + solid.along.z }]);
  const box = squareBox(corners,
    q => (q.x - host.start.x) * ux + (q.y - host.start.y) * uy,
    q => -(q.x - host.start.x) * uy + (q.y - host.start.y) * ux);
  if (!box) return null;
  const across = round((box.min[1] + box.max[1]) / 2);
  const { offset, width } = openingExtent(p, { from: box.min[0], to: box.max[0] });
  const hole = holeInFile(p, ctx, host, offset);
  // A frame can have a fitting gap around it. The ordinary cut margins preserve
  // that gap. Enlarging a recess or moving a measured frame to fit is not valid.
  if (!hole || hole.from < -CUT_MATCH_MM || hole.to > length + CUT_MATCH_MM ||
      hole.from > box.min[0] + CUT_MATCH_MM || hole.to < box.max[0] - CUT_MATCH_MM ||
      hole.lo > box.min[2] + CUT_MATCH_MM || hole.hi < box.max[2] - CUT_MATCH_MM) return FILL_CUT_CONFLICT;
  const matches = (a: number, b: number) => Math.abs(a - b) <= CUT_MATCH_MM;
  if (!matches(box.max[0] - box.min[0], width) ||
      (p.overall.height !== null && !matches(box.max[2] - box.min[2], p.overall.height))) return null;
  return { across, depth: round(box.max[1] - box.min[1]) };
}

/**
 * Whether the hole a door or window would cut with `values` (`OPENING_CUT_KEYS`), from `bottom` (world mm), overlaps
 * another door or window in the same wall: its body, or the hole the file cuts for it.
 */
function reachesOverNeighbour(p: ImportProduct, ctx: ImportRuleContext, host: Wall, opening: Opening, values: Readonly<Record<string, number>>, bottom: number): boolean {
  const wall = p.hostId ? ctx.product?.(p.hostId) : null;
  if (!wall) return false;
  const length = Math.hypot(host.end.x - host.start.x, host.end.y - host.start.y);
  if (!(length > 0)) return false;
  const ux = (host.end.x - host.start.x) / length, uy = (host.end.y - host.start.y) / length;
  const reach = (side: OpeningCutSide) => values[OPENING_CUT_KEYS[side]] ?? 0;
  const ours = {
    from: opening.offset - opening.width / 2 - reach("start"), to: opening.offset + opening.width / 2 + reach("end"),
    lo: bottom - reach("below"), hi: bottom + opening.height + reach("above"),
  };
  const overlaps = (o: { from: number; to: number; lo: number; hi: number }) => ours.from < o.to && o.from < ours.to && ours.lo < o.hi && o.lo < ours.hi;
  for (const other of ctx.openingsIn?.(wall) ?? []) {
    if (other.sourceId === p.sourceId) continue;
    const span = openingSpan(other.geometry, host.start, ux, uy);
    const b = other.geometry.bounds;
    if (span && b && overlaps({ from: span.from, to: span.to, lo: b.min.z, hi: b.max.z })) return true;
    const theirs = span ? holeInFile(other, ctx, host, (span.from + span.to) / 2) : null;
    if (theirs && overlaps(theirs)) return true;
  }
  return false;
}

/** A hole that reaches no further past the door or window than this, mm, on a side, is its own size there. */
const CUT_MATCH_MM = 1;

/** A door or window drawn further than this, mm, from the hole the file cuts for it isn't moved into it. */
const INTO_HOLE_MM = 100;

/** A hole the file cuts in a wall: `from..to` along the wall from its start, `lo..hi` world heights, mm. */
interface FileHole {
  readonly from: number;
  readonly to: number;
  readonly lo: number;
  readonly hi: number;
}

/**
 * How far to move a door or window, along its wall and up, to put it in the hole the file cuts for it: 0 when it is
 * already inside, within `CUT_MATCH_MM`. Its body places it, and a file can draw the body a little off the hole (a
 * window frame centred in a fitting gap, with the stated size the hole's); the hole is what the file cuts, so the
 * door or window goes in it. Null for one larger than the hole (no move puts it inside), or drawn more than
 * `INTO_HOLE_MM` from it.
 */
function intoHole(hole: FileHole, offset: number, width: number, bottom: number, height: number): { along: number; up: number } | null {
  const axis = (from: number, to: number, a: number, b: number): number | null => {
    if (to - from < b - a - CUT_MATCH_MM) return null;
    if (a < from - CUT_MATCH_MM) return Math.min(from - a, to - b);
    if (b > to + CUT_MATCH_MM) return Math.max(to - b, from - a);
    return 0;
  };
  // Only a door or window drawn on or next to its hole goes in it; one drawn further away stays where its body is
  // (the file's fill link may be wrong), as before.
  const gap = (from: number, to: number, a: number, b: number) => Math.max(0, from - b, a - to);
  if (gap(hole.from, hole.to, offset - width / 2, offset + width / 2) > INTO_HOLE_MM || gap(hole.lo, hole.hi, bottom, bottom + height) > INTO_HOLE_MM) return null;
  const along = axis(hole.from, hole.to, offset - width / 2, offset + width / 2);
  const up = axis(hole.lo, hole.hi, bottom, bottom + height);
  return along === null || up === null ? null : { along, up };
}

/**
 * The hole the file cuts in the wall for a door or window, along the host wall from its start and in world heights:
 * the opening element it fills, when that is a box square to the wall; else, in a wall the file draws as pieces with a gap for each door, the gap it is in
 * (full height, as the pieces stand). Null: the file draws neither.
 */
function holeInFile(p: ImportProduct, ctx: ImportRuleContext, host: PlanAxis, offset: number): FileHole | null {
  const dx = host.end.x - host.start.x;
  const dy = host.end.y - host.start.y;
  const length = Math.hypot(dx, dy);
  if (!(length > 0)) return null;
  const ux = dx / length;
  const uy = dy / length;
  const along = (x: number, y: number) => (x - host.start.x) * ux + (y - host.start.y) * uy;
  if (p.filledOpening) {
    const across = (q: ImportPoint) => -(q.x - host.start.x) * uy + (q.y - host.start.y) * ux;
    // Only a box square to the wall: every corner on its bounding box's, all eight there. A hole of another shape (a
    // trapezoid, one turned in plan, a sloped extrusion) isn't one the model can cut: the door cuts its own size.
    const box = squareBox(p.filledOpening.points, (q) => along(q.x, q.y), across);
    if (!box) return null;
    // The model cuts through the full wall. A recess, even a rectangular
    // one, cannot justify shifting the door or enlarging its through-hole.
    if (box.min[1] > -host.thickness / 2 + CUT_MATCH_MM || box.max[1] < host.thickness / 2 - CUT_MATCH_MM) return null;
    return { from: box.min[0], to: box.max[0], lo: box.min[2], hi: box.max[2] };
  }
  const wall = p.hostId ? ctx.product?.(p.hostId) : null;
  const run = wall ? pieceRun(wall.geometry) : null;
  if (!run) return null;
  const rl = Math.hypot(run.end.x - run.start.x, run.end.y - run.start.y);
  if (!(rl > 0)) return null;
  const at = (d: number) => along(run.start.x + ((run.end.x - run.start.x) / rl) * d, run.start.y + ((run.end.y - run.start.y) / rl) * d);
  for (const [g0, g1] of run.gaps) {
    const from = Math.min(at(g0), at(g1));
    const to = Math.max(at(g0), at(g1));
    if (offset > from && offset < to) return { from, to, lo: run.bottom, hi: run.top };
  }
  return null;
}

/**
 * How far the hole the file cuts for a door or window reaches past it on each side, as the values that make the
 * model cut that hole (`OPENING_CUT_KEYS`). Null when the file draws no hole of its own, or one the opening's own size
 * already matches within `CUT_MATCH_MM` on every side, or one that doesn't hold the whole door or window (the model's
 * hole always does): the record is then as before.
 */
function cutFromFile(hole: FileHole, p: ImportProduct, ctx: ImportRuleContext, host: Wall, own: Level, opening: Opening): { values: Record<string, number> } | null {
  const floor = p.hostId ? hostLevel(ctx, p.hostId, host, own) : null;
  const profile = floor ? OPENING_VOID_ROW.voidOf(opening, host, { [host.id]: host })?.profile : null;
  if (!floor || !profile) return null;
  const base = floor.elevationMm + wallBaseAtMm(host, opening.offset);
  const xs = profile.map((q) => q.x);
  const ys = profile.map((q) => q.y);
  const a = Math.min(...xs), b = Math.max(...xs), lo = Math.min(...ys), hi = Math.max(...ys);
  const length = Math.hypot(host.end.x - host.start.x, host.end.y - host.start.y);
  // What the file cuts past the wall's ends or below its base takes nothing from this wall.
  const margins: Record<OpeningCutSide, number> = {
    start: a - Math.max(hole.from, Math.min(0, a)),
    end: Math.min(hole.to, Math.max(length, b)) - b,
    below: lo - Math.max(hole.lo - base, Math.min(0, lo)),
    above: hole.hi - base - hi,
  };
  if ((Object.keys(margins) as OpeningCutSide[]).some((side) => margins[side] < -CUT_MATCH_MM)) return null;
  const values: Record<string, number> = {};
  for (const side of Object.keys(margins) as OpeningCutSide[]) if (margins[side] > CUT_MATCH_MM) values[OPENING_CUT_KEYS[side]] = round(margins[side]);
  return Object.keys(values).length > 0 ? { values } : null;
}

/**
 * Why a door or window isn't in a wall when the file puts it in an element that isn't one (a window frame written as
 * a building element proxy): "the file puts it in a building element proxy, not a wall". Null when it is a wall.
 */
function notWallHost(host: ImportProduct | null): string | null {
  if (!host) return null;
  const entities = [host.entity, ...(host.generalEntities ?? [])];
  if (entities.some((e) => /^IfcWall/i.test(e))) return null;
  const words = host.entity.replace(/^Ifc/i, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return `the file puts it in ${/^[aeiou]/.test(words) ? "an" : "a"} ${words}, not a wall`;
}

/**
 * The level a converted host wall stands on: the one `kernel.wall` read for it, else the opening's own when the wall
 * is on it (a wall another rule brought in), else null.
 */
function hostLevel(ctx: ImportRuleContext, hostSourceId: string, host: Wall, own: Level): Level | null {
  const read = wallReads.get(ctx.joinedTo)?.get(hostSourceId);
  if (read) return read.level;
  const onOwn = host.placement && "levelId" in host.placement ? host.placement.levelId === own.id : host.partition?.level === own.name;
  return onOwn ? own : null;
}

/**
 * The sill to write on an opening, from where its bottom is in the file: its height above the base of the wall it
 * is in, as the model draws it (`hosting/rows.ts`) and as the linked copy for loads measures it. Null when the
 * record already draws it there (a door on its wall's base, a window at the default), so such an opening comes in
 * as the same record as before. An opening that starts below its wall's base is put on the base, with a note: a
 * sill is 0 or more. An opening whose head ends above its wall's top keeps the file's sill; the model allows it.
 */
function sillFromFile(p: ImportProduct, ctx: ImportRuleContext, bottomMm: number, host: Wall, own: Level, plain: Opening): number | null {
  const label = p.tag?.trim() || p.name?.trim() || p.sourceId;
  const floor = p.hostId ? hostLevel(ctx, p.hostId, host, own) : null;
  if (!floor) {
    ctx.note(`${label}: the wall it is in stands on another level, so it was brought in at its usual height in that wall, not the file's; check it`);
    return null;
  }
  const raw = steady(bottomMm - (floor.elevationMm + wallBaseAtMm(host, plain.offset)));
  if (raw <= -ON_DATUM_MM) ctx.note(`${label}: it starts ${lengthText(-raw)} below the bottom of the wall it is in, so it was brought in standing on the wall's base`);
  const drawn = OPENING_VOID_ROW.voidOf(plain, host, { [host.id]: host })?.profile.reduce((lo, q) => Math.min(lo, q.y), Infinity);
  const sill = Math.max(0, raw) + 0;
  // A sill on the base, by float noise, is the base: the same band as a wall's bottom on its level.
  if (drawn === 0 && sill < ON_DATUM_MM) return null;
  return sill === drawn ? null : sill;
}

function isRunDomain(v: unknown): v is RunDomain {
  return typeof v === "string" && (RUN_DOMAINS as readonly string[]).includes(v);
}

type ServiceRow = ReturnType<typeof activeServiceRegistry>["rows"][number];

/**
 * The registered system kind a file group reads as: the one the file names, when this model has it; else the one
 * whose IFC home and words match it best (two kinds can share one IFC home). `connector`: only among the kinds that
 * connector carries.
 */
function systemRowOf(group: ImportGroup, connector: string | null): ServiceRow | null {
  const words = `${group.name ?? ""} ${group.objectType ?? ""}`.toLowerCase();
  const fits = (row: ServiceRow): boolean => row.asSystem && (connector === null || row.connector === connector);
  const named = group.stated?.systemKind ? activeServiceRegistry().rows.find((row) => row.id === group.stated?.systemKind && fits(row)) : undefined;
  if (named) return named;
  let best: { row: ServiceRow; score: number } | null = null;
  for (const row of activeServiceRegistry().rows) {
    if (!fits(row)) continue;
    let score = 0;
    if (group.predefinedType && row.ifc.predefinedType === group.predefinedType) score += 2;
    if (group.objectType && row.ifc.objectType && row.ifc.objectType.toLowerCase() === group.objectType.toLowerCase()) score += 2;
    if (row.label.toLowerCase().split(/\s+/).every((w) => words.includes(w))) score += 3;
    if (score > 0 && (!best || score > best.score)) best = { row, score };
  }
  return best?.row ?? null;
}

/** The system a run's file group becomes: the registered system kind whose IFC home and words match it. */
function systemFor(ctx: ImportRuleContext, p: ImportProduct, domain: RunDomain): MepSystem | string {
  const groupId = p.groupIds.find((id) => ctx.group(id) !== null);
  const group = groupId ? ctx.group(groupId) : null;
  if (!group || !groupId) return "the file doesn't put it in a system";
  return ctx.shared<MepSystem>(`system:${groupId}`, () => {
    const best = systemRowOf(group, connectorDomainOf(domain));
    if (!best) return `no registered system kind matches its system "${group.name ?? groupId}"`;
    const stated = statedSystemClass(group);
    const slopes = domain === "pipe" && best.id === group.stated?.systemKind && isGravity(best.id)
      ? pipeDesignSchema.shape.slopes.safeParse(group.stated.pipeSlopeBands)
      : undefined;
    const record: MepSystem = {
      id: ctx.idFor(groupId),
      kind: "mep_system",
      version: 0,
      authoredRev: {},
      partition: { ...GLOBAL_PARTITION, discipline: ctx.cls.discipline },
      name: (group.name?.trim() || "Imported system").slice(0, 120),
      systemKind: best.id,
      domain,
      provenance: { ...ctx.provenance(p), ifcGlobalId: groupId },
      ...(stated ? { classId: stated.classId } : {}),
      ...(stated && Object.keys(stated.values).length > 0 ? { values: stated.values } : {}),
      ...(slopes?.success && slopes.data ? { design: { pipe: { slopes: slopes.data } } } : {}),
    };
    return record;
  });
}

/**
 * The class a file group says it is, when this model has that class for systems, with the values its fields take
 * from the group's own property sets: text, yes/no and choices as the file spells them, a number in the unit the file
 * settles for it. Null when the group names no class, or one this model can't put on a system.
 */
function statedSystemClass(group: ImportGroup): { readonly classId: string; readonly values: Record<string, ParamValue> } | null {
  const classId = group.stated?.classId;
  if (!classId) return null;
  const registry = withPackParameters(activeClassRegistry());
  const cls = registry.getClass(classId);
  if (!cls || cls.abstract || !cls.recognize?.elementKinds?.includes("mep_system")) return null;
  const values: Record<string, ParamValue> = {};
  for (const f of registry.fieldsFor(classId)) {
    if (!f.key || !f.ifc || !("pset" in f.ifc) || f.binding !== "instance") continue;
    const v = group.properties?.[f.ifc.pset]?.[f.ifc.property];
    if (v === undefined) continue;
    if (f.valueType === "quantity") {
      const si = group.quantities?.[f.ifc.pset]?.[f.ifc.property];
      const unit = f.storedUnit ?? f.unit;
      // To a billionth of the stored unit: the conversion's float noise is not a different value. A number the file
      // settles no unit for is as the field stores it: the file names this model's class, and this model's export
      // writes a number as it is stored when IFC has no measure for its unit (a percentage, inches an hour).
      if (si !== undefined && unit) values[f.key] = Math.round(fromSI(si, unit) * 1e9) / 1e9;
      else if (si === undefined && typeof v === "number" && Number.isFinite(v)) values[f.key] = v;
    } else if (f.valueType === "text" && typeof v === "string") values[f.key] = v.slice(0, 400);
    else if (f.valueType === "boolean" && typeof v === "boolean") values[f.key] = v;
    else if (f.valueType === "choice" && typeof v === "string" && (!f.choices || f.choices.some((c) => c.toLowerCase() === v.toLowerCase()))) values[f.key] = v;
  }
  return { classId, values };
}

/**
 * A trade-sized straight's body and its IFC ports end at the bend face. The native run instead ends at
 * the bend's centre-line intersection. Only follow a unique, coincident join to a named bend whose
 * insertion point lies on the outward continuation of this run. Never snap to a nearby unjoined bend.
 */
function trimmedRunEnd(ctx: ImportRuleContext, p: ImportProduct, face: ImportPoint, other: ImportPoint): ImportPoint {
  const ports = p.ports.filter((port) => port.position && dist3(port.position, face) <= MEET_MM);
  if (ports.length !== 1) return face;
  const joins = ctx.joinedTo(ports[0]!);
  const far = joins[0];
  if (joins.length !== 1 || !far?.port.position || dist3(far.port.position, face) > MEET_MM) return face;
  const bend = far.product;
  const bounds = bend.geometry.bounds;
  if (bend.predefinedType !== "BEND" || !bend.fittingMake || !bend.placement || !bounds) return face;
  const family = fittingFamily(bend.fittingMake.family);
  if (!family || !p.runSizing?.tradeSize || !sizeFitsDomain(p.runSizing.tradeSize, family.domain)) return face;
  const at = bend.placement.origin;
  const axis = dir3(sub3(face, other));
  const v = sub3(at, face);
  const along = dot3(v, axis);
  if (along <= 0 || along > dist3(bounds.min, bounds.max) + MEET_MM) return face;
  return Math.hypot(v.x - along * axis.x, v.y - along * axis.y, v.z - along * axis.z) <= MEET_MM ? at : face;
}

/** A straight run segment of the class's run domain, in the system the file puts it in. */
const runSegment: ImportRuleDef = {
  id: "kernel.run_segment",
  label: "Straight run segments",
  forKinds: ["run_segment"],
  convert(p, ctx) {
    const level = needLevel(ctx, p);
    if (typeof level === "string") return fail(level);
    const pipeEntity = p.entity === "IfcPipeSegment" || p.generalEntities?.includes("IfcPipeSegment");
    // A utility class can serve several run domains. Its explicit trade size disambiguates a round raceway.
    const domain = ctx.fields.domain ?? (pipeEntity ? "pipe" : p.runSizing?.tradeSize?.shape);
    if (!isRunDomain(domain)) return fail(`${ctx.cls.label} doesn't say what kind of run it is`);
    const sweep = straightSweep(p.geometry);
    if (!sweep) return fail(p.geometry.unread ? `its shape is ${p.geometry.unread}` : "it isn't one straight piece with a constant section");
    const trade = p.runSizing?.tradeSize;
    if (trade && (sweep.section.shape !== "round" || Math.abs(drawnWidth(trade) - sweep.section.diameter) > 0.1)) {
      return fail("the run section doesn't match the envelope for its stated trade size and type");
    }
    const size: RunSize | string = sweep.section.shape === "round"
      ? domain === "pipe" ? importedPipeSize(p, sweep.section.diameter)
        : trade ?? { shape: "round", diameter: round(sweep.section.diameter) }
      : { shape: "rect", width: round(sweep.section.width), height: round(sweep.section.height) };
    if (typeof size === "string") return fail(size);
    if (!sizeFitsDomain(size, domain)) return fail("its size needs the add-on that owns these runs' sizes (nominal size and material) to come in");
    const system = systemFor(ctx, p, domain);
    if (typeof system === "string") return fail(system);
    const z = level.elevationMm;
    // Keep the slope of a short run near its required pitch; rounding both ends to tenths can change it.
    const coordinate = size.shape === "pipe" ? unitPart : round;
    const start = trade ? trimmedRunEnd(ctx, p, sweep.start, sweep.end) : sweep.start;
    const end = trade ? trimmedRunEnd(ctx, p, sweep.end, sweep.start) : sweep.end;
    const record: RunSegment = {
      ...base(ctx, p, level),
      kind: "run_segment",
      domain,
      systemId: system.id,
      levelId: level.id,
      start: { x: coordinate(start.x), y: coordinate(start.y), z: coordinate(start.z - z) },
      end: { x: coordinate(end.x), y: coordinate(end.y), z: coordinate(end.z - z) },
      size,
      links: {},
      branches: [],
      flow: 0,
    };
    return { ok: true, records: [record] };
  },
};

/** How near two points the file states must be to count as one, mm (records are rounded to 0.1 mm on the way in). */
const MEET_MM = 1;

// The fitting shapes by their place in `FITTING_TYPES`, so this file spells none of them out.
const [BEND_SHAPE, TRANSITION_SHAPE, SIDE_BRANCH, THROUGH_BRANCH, ANGLED_BRANCH, CAP_SHAPE, , INLINE_ITEM] = FITTING_TYPES;
/** The file's fitting types for a fitting that sits between runs at one point. */
const POINT_FITTINGS: Readonly<Record<string, FittingType>> = { BEND: BEND_SHAPE, TRANSITION: TRANSITION_SHAPE, OBSTRUCTION: CAP_SHAPE };
/** The file's fitting type for a fitting where a branch leaves the side of a run. */
const BRANCH_FITTING = "JUNCTION";
const BRANCH_SHAPES: readonly FittingType[] = [SIDE_BRANCH, THROUGH_BRANCH, ANGLED_BRANCH];

const NO_PLACE_ON_RUN = "it branches off the side of a run, and the file doesn't say where on that run";
const RUN_SPLIT_AT_IT = "the run it branches from is cut in two at it in the file, and a branch here sits on one unbroken run";

/** A converted straight piece that the file joins one opening of a fitting to. */
interface RunMeeting {
  readonly product: ImportProduct;
  readonly segment: RunSegment;
  /** The floor the piece's heights are from, mm from the model's zero. */
  readonly floor: number;
  /** Where the file says they meet, from the model's zero. */
  readonly here: ImportPoint;
  /** The way the piece's own connection point there faces, when the file says. */
  readonly facing: ImportPoint | null;
}

function runMeeting(ctx: ImportRuleContext, level: Level, port: ImportPort, far: ImportJoin): RunMeeting | string {
  const record = ctx.converted(far.product.sourceId);
  if (!record) return "something it joins stays on the linked model";
  if (record.kind === "part") return "its branch joins a part directly, which isn't read from the file yet";
  if (record.kind !== "run_segment") return "it joins something other than a straight run, which isn't read from the file yet";
  let here = far.port.position ?? port.position;
  if (!here) return "the file doesn't say where its openings are";
  if (far.product.runSizing?.tradeSize) {
    const sweep = straightSweep(far.product.geometry);
    if (sweep && dist3(here, sweep.start) <= MEET_MM) here = trimmedRunEnd(ctx, far.product, sweep.start, sweep.end);
    else if (sweep && dist3(here, sweep.end) <= MEET_MM) here = trimmedRunEnd(ctx, far.product, sweep.end, sweep.start);
  }
  return { product: far.product, segment: record, floor: (ctx.level(far.product) ?? level).elevationMm, here, facing: far.port.direction ?? null };
}

/** The end of a converted straight piece that one opening of a fitting joins. */
interface JoinedEnd {
  readonly product: ImportProduct;
  readonly segment: RunSegment;
  readonly end: "start" | "end";
  /** That end, with its height from the floor asked for. */
  readonly at: RunPoint;
  /** Unit vector from that end along the piece: out of the fitting through the opening. */
  readonly away: RunPoint;
}

/** The end of the piece at the point the file joins it, heights from `floorMm`; null when that point isn't one of its ends. */
function endAt(m: RunMeeting, floorMm: number): JoinedEnd | null {
  const gap = (q: RunPoint) => Math.hypot(q.x - m.here.x, q.y - m.here.y, q.z + m.floor - m.here.z);
  const end = gap(m.segment.start) <= gap(m.segment.end) ? "start" : "end";
  const [from, to] = end === "start" ? [m.segment.start, m.segment.end] : [m.segment.end, m.segment.start];
  if (gap(from) > MEET_MM) return null;
  return { product: m.product, segment: m.segment, end, at: { x: from.x, y: from.y, z: round(from.z + m.floor - floorMm) }, away: dir3(sub3(to, from)) };
}

/** Half the size of a piece's section, corner to corner: how far off its centre line a point on its faces can be. */
function sectionReach(size: RunSize): number {
  if (size.shape === "rect" || size.shape === "oval") return Math.hypot(size.width, size.height) / 2;
  return size.shape === "round" ? size.diameter / 2 : 0;
}

/** How far along the piece, from its start, the file joins it, when that is between its ends; null when it is at an end or off the piece. */
function alongSide(m: RunMeeting): number | null {
  const axis = segmentAxis(m.segment);
  const from = sub3({ x: m.here.x, y: m.here.y, z: m.here.z - m.floor }, m.segment.start);
  const s = dot3(from, axis);
  if (s <= MEET_MM || s >= segmentLength3(m.segment) - MEET_MM) return null;
  const off = Math.hypot(from.x - axis.x * s, from.y - axis.y * s, from.z - axis.z * s);
  return off <= sectionReach(m.segment.size) + MEET_MM ? s : null;
}

/** The system a converted run piece is in (made when the piece came in). */
function systemOfRun(ctx: ImportRuleContext, joined: { readonly product: ImportProduct; readonly segment: RunSegment }): MepSystem | string {
  const system = systemFor(ctx, joined.product, joined.segment.domain);
  if (typeof system === "string") return system;
  return system.id === joined.segment.systemId ? system : "the system of the run it joins couldn't be read from the file";
}

const ID_WORD = /^[A-Za-z0-9_-]{1,40}$/;

/** Ids for a fitting's openings: the file's names for them when they can be ids (`a`, `b`), else letters in the file's order. */
function openingIds(ports: readonly ImportPort[]): string[] {
  const names = ports.map((port) => port.name?.trim() ?? "");
  const usable = names.every((n) => ID_WORD.test(n)) && new Set(names).size === names.length;
  return usable ? names : ports.map((_, i) => String.fromCharCode(97 + i));
}

/** The fields every imported fitting carries; it is filed with the run it joins (its class is every discipline's, so it has none of its own). */
function fittingBase(ctx: ImportRuleContext, p: ImportProduct, level: Level, run: RunSegment, system: MepSystem) {
  return {
    id: ctx.idFor(p.sourceId),
    version: 0,
    authoredRev: {},
    partition: { ...ctx.partition(level), ...(run.partition ? { discipline: run.partition.discipline } : {}) },
    provenance: ctx.provenance(p),
    kind: "run_fitting" as const,
    domain: run.domain,
    systemId: system.id,
    levelId: level.id,
  };
}

/** The settings the file gives a fitting, each number in the unit its setting stores; one whose unit the file doesn't settle, or settles as another kind of unit, is left out. */
function fileSettings(values: NonNullable<ImportProduct["fittingMake"]>["values"]): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  for (const v of values) {
    const { name, unit } = v.parameter;
    if (typeof v.value === "string") out[name] = v.value;
    if (typeof v.value !== "number" || v.unit === undefined || unit === undefined) continue;
    if (v.unit === unit) out[name] = v.value;
    else if (isUnitCode(v.unit) && isUnitCode(unit)) {
      try {
        // A float's conversion noise taken off: twelve figures hold every number a person types.
        out[name] = Number(convert(v.value, v.unit, unit).toPrecision(12)) + 0;
      } catch {
        // Units of another kind: the value stays out, and the make's own applies.
      }
    }
  }
  return out;
}

/**
 * The make the file names for a fitting and the settings it gives, when an add-on in force makes that family and it
 * fits this fitting (`familyMismatch`, the check placing one uses); `base` are settings that apply where the file
 * gives none. Null otherwise: the fitting is read as before.
 */
function fileMake(p: ImportProduct, fit: Parameters<typeof familyMismatch>[1], base?: Readonly<Record<string, number | string>>): { readonly family: FittingFamily; readonly params?: Record<string, number | string> } | null {
  const make = p.fittingMake;
  const family = make ? fittingFamily(make.family) : null;
  if (!make || !family || familyMismatch(family, fit) !== null) return null;
  const params = resolveParams(family, { ...base, ...fileSettings(make.values) });
  // A make with no settings has none to keep.
  return { family, ...(Object.keys(params).length > 0 ? { params } : {}) };
}

/** One opening of a fitting that sits between runs: where it is, which way out, its size and what it joins. */
interface FittingOpening {
  /** Heights from the fitting's own level floor. */
  readonly at: RunPoint;
  /** Unit vector out of the fitting through the opening. */
  readonly away: RunPoint;
  readonly size: RunSize;
  readonly link: { readonly elementId: ElementId; readonly port: string };
  /** The straight piece it joins; null when it joins a part's connector. */
  readonly run: JoinedEnd | null;
}

/**
 * An opening on a part's connector, read from the part's own connection point in the file: it sits there, faces the
 * other way, and is that size. The plan checks the connector takes it when it writes the link back (`joins.ts`).
 */
function partOpening(level: Level, port: ImportPort, far: ImportJoin, part: PartInstance): FittingOpening | string {
  if (!far.connector) return "it joins a part at a point that wasn't brought in as one of the part's connection points";
  const here = far.port.position ?? port.position;
  if (!here) return "the file doesn't say where its openings are";
  const facing = far.port.direction ?? null;
  if (!facing) return "the file doesn't say which way the part's connection point it joins faces";
  const opening = far.port.size ?? null;
  if (!opening) return "the file doesn't give the size of the part's connection point it joins";
  const size: RunSize = opening.shape === "rect" ? { shape: "rect", width: round(opening.width), height: round(opening.height) } : { shape: "round", diameter: round(opening.diameter) };
  return { at: { x: round(here.x), y: round(here.y), z: round(here.z - level.elevationMm) }, away: dir3({ x: -facing.x, y: -facing.y, z: -facing.z }), size, link: { elementId: part.id, port: far.connector }, run: null };
}

/** A bend, a transition or an end cap, read from what its openings join: the ends, directions and sizes of straight pieces, and a part's connection points. */
function pointFitting(p: ImportProduct, ctx: ImportRuleContext, level: Level, shape: FittingType): ImportRuleResult {
  const ends: FittingOpening[] = [];
  for (const port of p.ports) {
    const joins = ctx.joinedTo(port);
    const [far] = joins;
    if (!far) return fail("the file doesn't say what one of its openings joins");
    if (joins.length > 1) return fail("one of its openings joins more than one thing");
    const record = ctx.converted(far.product.sourceId);
    if (record?.kind === "part") {
      const opening = partOpening(level, port, far, record);
      if (typeof opening === "string") return fail(opening);
      ends.push(opening);
      continue;
    }
    const meeting = runMeeting(ctx, level, port, far);
    if (typeof meeting === "string") return fail(meeting);
    const end = endAt(meeting, level.elevationMm);
    if (!end) return fail("it doesn't meet the end of a run it joins");
    ends.push({ at: end.at, away: end.away, size: end.segment.size, link: { elementId: end.segment.id, port: end.end }, run: end });
  }
  if (ends.length === 0) return fail("the file doesn't say what its openings join");
  const what = shape === BEND_SHAPE ? "a bend" : shape === TRANSITION_SHAPE ? "a transition" : "an end cap";
  const openings = shape === CAP_SHAPE ? 1 : 2;
  if (ends.length !== openings) return fail(`it is written as ${what}, which has ${openings === 1 ? "one opening" : "two openings"}, but the file gives it ${ends.length}`);
  // What it is (the kind of run, its system) comes from a run it joins; a part alone doesn't say.
  const run = ends.find((e) => e.run !== null)?.run;
  if (!run) return fail("it joins no run, only parts, so nothing says which system it is in");
  if (ends.some((e) => e.run !== null && e.run.segment.systemId !== run.segment.systemId)) return fail("it joins runs of different systems");
  const { domain, size: runSize } = run.segment;
  if (ctx.fields.domain !== undefined && ctx.fields.domain !== domain) return fail(`${ctx.cls.label} doesn't take the kind of run it joins`);
  const sizedEnds = runSize.shape === "pipe" ? ends.map((end): FittingOpening =>
    end.run === null && end.size.shape === "round"
      ? { ...end, size: { ...runSize, nominalMm: end.size.diameter } }
      : end,
  ) : ends;
  const [a, b] = sizedEnds;
  if (!a || sizedEnds.some((e) => !sizeFitsDomain(e.size, domain))) return fail("the part's connection point it joins isn't a size these runs have");
  const system = systemOfRun(ctx, run);
  if (typeof system === "string") return fail(system);
  let angleDeg: number | undefined;
  if (b) {
    if (dist3(a.at, b.at) > MEET_MM) return fail("its openings aren't at one point, the way a fitting here meets its runs");
    const between = angleBetween(a.away, b.away);
    const same = sameSize(a.size, b.size);
    if (shape === BEND_SHAPE) {
      if (180 - between < 0.5) return fail("it is written as a bend, but the runs it joins run straight through");
      if (!same && !sameSize(onItsSide(a.size), b.size)) return fail("it is written as a bend, but the runs it joins differ in size");
      const turn = 180 - between;
      // A fitting made for set angles (a quarter or an eighth bend) keeps the angle it is made for; laid to a pitch it turns a little off that.
      const made = a.size.shape === "pipe" ? pipeTurnAngles(system.systemKind, a.size).filter((deg) => Math.abs(deg - turn) <= PIPE_TURN_TOLERANCE_DEG).sort((x, y) => Math.abs(x - turn) - Math.abs(y - turn))[0] : undefined;
      angleDeg = made ?? round(turn);
    } else {
      if (between < 179.5) return fail("it is written as a transition, but the runs it joins turn there");
      if (same) return fail("it is written as a transition, but the runs it joins are the same size");
      if (transitionReason(a.size, b.size)) return fail("one transition here can't join the two sizes it is between");
    }
  }
  const ids = openingIds(p.ports);
  const ports: RunPort[] = sizedEnds.map((e, i) => ({ id: ids[i] ?? String(i), position: e.at, direction: e.away, size: e.size, link: e.link }));
  const make = fileMake(p, { fittingType: shape, domain, sizes: sizedEnds.map((e) => e.size), systemKind: system.systemKind, ...(angleDeg !== undefined ? { angleDeg } : {}) });
  const record: RunFitting = {
    ...fittingBase(ctx, p, level, run.segment, system),
    fittingType: shape,
    label: (p.name?.trim() || fittingLabel(shape, systemRules(system.systemKind), null, angleDeg)).slice(0, 120),
    position: a.at,
    ...(angleDeg !== undefined ? { angleDeg } : {}),
    ports,
    ...(make ? { family: make.family.id, ...(make.params ? { params: make.params } : {}) } : {}),
  };
  return { ok: true, records: [record] };
}

/**
 * Where a branch sits on the run it leaves: how far along, which way out (a side, the top or bottom, or a level
 * direction off a riser) and how far across that face. `out` is the way the branch leaves; `off` is the run's
 * connection point for it, from the point of the run's centre line that far along.
 */
function hostedOn(host: RunSegment, s: number, out: RunPoint, off: RunPoint): HostedOn | string {
  const axis = segmentAxis(host);
  const along = Math.round(s * 1000) / 1000;
  const plan = Math.hypot(axis.x, axis.y);
  const level = Math.hypot(out.x, out.y);
  if (plan < 1e-6) {
    if (level < 1e-6) return "its branch leaves a riser straight up or down, and a branch here leaves a riser level";
    return { segmentId: host.id, s: along, side: 1, dir: { x: Math.round((out.x / level) * 1e6) / 1e6, y: Math.round((out.y / level) * 1e6) / 1e6 } };
  }
  const left = { x: -axis.y / plan, y: axis.x / plan, z: 0 };
  if (Math.abs(out.z) > level) {
    const up = out.z > 0 ? 1 : -1;
    const t = round(dot3(off, left) * up);
    return { segmentId: host.id, s: along, side: 1, face: up > 0 ? "top" : "bottom", ...(t !== 0 ? { t } : {}) };
  }
  const leftward = dot3(out, left);
  if (Math.abs(leftward) < 1e-6) return "its branch runs along the run it leaves, not out of its side";
  const side = leftward > 0 ? 1 : -1;
  const t = round(-side * off.z);
  const placement = { segmentId: host.id, s: along, side, ...(t !== 0 ? { t } : {}) } as const;
  if (host.domain !== "pipe") return placement;
  // Invert hostedPoints in plan. Pitch changes the 3D angle, and the outward port leans upstream.
  const forward = (out.x * axis.x + out.y * axis.y) / plan;
  // Retain millidegrees through the one-degree family and square-branch checks.
  const angleDeg = Math.round(((Math.atan2(Math.abs(leftward), Math.abs(forward)) * 180) / Math.PI) * 1000) / 1000;
  if (angleDeg < 15) return "its branch leaves the pipe at less than 15 degrees";
  if (90 - angleDeg <= 1) return placement;
  return { ...placement, angleDeg, downstreamSign: forward < 0 ? 1 : -1 };
}

/** Where a double fitting's second opening sits: the same place on the run, turned to the other side (`hosted-double.ts`). */
function oppositeAt(host: RunSegment, hosted: HostedOn, outward: RunPoint): { readonly branch: RunPoint; readonly outward: RunPoint } {
  const stored = hosted.angleDeg === undefined ? hosted : { ...hosted, dir: { x: outward.x, y: outward.y } };
  const o = oppositeHostedOn(host, stored);
  const at = hostedPoints(host, o.s, o.side, o.dir, o.face, o.t, undefined, o);
  return { branch: at.branch, outward: at.outward };
}

/** A round opening can lie on the axis itself. Match heading as well as position,
 * measuring angles in plan so an allowed pipe pitch doesn't change the heading. */
function leavesOpening(branch: JoinedEnd, direction: RunPoint): boolean {
  if (branch.segment.domain !== "pipe") return angleBetween(branch.away, direction) <= 1;
  return isPitchedOrLevel(branch.segment) && matchesBranchHeading(branch.away, direction);
}

/**
 * A fitting where a branch leaves the side of a run. The file says which run and where by a connection point on that
 * run between its ends, joined to the fitting: the run it is on is the host, and the point's place along it is the
 * distance. The fitting has one opening, the branch.
 */
function branchFitting(p: ImportProduct, ctx: ImportRuleContext, level: Level): ImportRuleResult {
  const sides: Array<{ readonly meeting: RunMeeting; readonly s: number }> = [];
  const ends: Array<{ readonly port: ImportPort; readonly meeting: RunMeeting }> = [];
  for (const port of p.ports) {
    // Opposed pipes need separate openings, even when both meet at one point.
    if (port.connectedTo.length > 1) return fail("one of its openings joins more than one thing");
    for (const far of ctx.joinedTo(port)) {
      const meeting = runMeeting(ctx, level, port, far);
      if (typeof meeting === "string") return fail(meeting);
      const s = alongSide(meeting);
      if (s !== null) sides.push({ meeting, s });
      else ends.push({ port, meeting });
    }
  }
  const [on] = sides;
  if (!on) return fail(ends.length > 1 ? RUN_SPLIT_AT_IT : NO_PLACE_ON_RUN);
  if (sides.length > 1) return fail("the file puts it on the side of more than one run");
  // One branch; or two from opposite sides at one point, a double fitting (`hosted-double.ts`), the second named `branch_2` when the file names it.
  const ordered = ends.length === 2 && ends[0]?.port.name?.trim() === OPPOSITE_BRANCH_PORT ? [ends[1]!, ends[0]!] : ends;
  const [out, out2] = ordered;
  if (!out) return fail("the file joins nothing to its branch");
  if (ends.length > 2) return fail("it has more than two branches, and a branch fitting here has one, or two from opposite sides");
  const host = on.meeting.segment;
  // A branch fitting's place follows its host, so it is on the host's level and its heights are from that floor.
  const hostLevel = ctx.level(on.meeting.product) ?? level;
  const branch = endAt(out.meeting, hostLevel.elevationMm);
  if (!branch) return fail("its branch doesn't meet the end of the run joined to it");
  if (branch.segment.id === host.id) return fail("the file joins its branch to the run it sits on");
  if (branch.segment.systemId !== host.systemId) return fail("it joins runs of different systems");
  if (ctx.fields.domain !== undefined && ctx.fields.domain !== host.domain) return fail(`${ctx.cls.label} doesn't take the kind of run it joins`);
  const system = systemOfRun(ctx, on.meeting);
  if (typeof system === "string") return fail(system);
  const rules = systemRules(system.systemKind);
  const lie = sub3(host.end, host.start);
  const level0 = Math.abs(lie.z) < 0.01;
  const plumb = Math.hypot(lie.x, lie.y) < 0.01;
  // The same limit the model checks: off a level run or a round riser (pipe has its own checks, and takes them pitched too).
  if (host.domain !== "pipe" && !level0 && !(plumb && !hasSides(host.size))) return fail(plumb ? "it leaves a riser with flat sides, and a branch here leaves a level run or a round riser" : "it leaves a sloped run, and a branch here leaves a level run or a round riser");
  // Which way out: the way the run's own connection point for the branch faces when the file says, else the way the branch's first piece runs.
  const axis = segmentAxis(host);
  const { here, floor, facing } = on.meeting;
  const off = sub3({ x: here.x, y: here.y, z: here.z - floor }, { x: host.start.x + axis.x * on.s, y: host.start.y + axis.y * on.s, z: host.start.z + axis.z * on.s });
  // A double fitting's run connection point faces neither branch: its first branch says which way out.
  const hosted = hostedOn(host, on.s, facing && !out2 ? dir3(facing) : branch.away, off);
  if (typeof hosted === "string") return fail(hosted);
  const fits = (leg: JoinedEnd) => branchFitsTrunk(leg.segment.size, host.size, hosted.face, rules.branchMayEqualTrunk, hosted.t).ok;
  if (!fits(branch)) {
    return fail(rules.branchMayEqualTrunk ? "its branch is larger than the run it leaves" : "its branch does not fit on the face of the run it leaves");
  }
  const at = hostedPoints(host, hosted.s, hosted.side, hosted.dir, hosted.face, hosted.t, undefined, hosted);
  const angle = hosted.angleDeg === undefined ? {} : { angleDeg: hosted.angleDeg };
  if (dist3(at.branch, branch.at) > MEET_MM) return fail("its branch doesn't start on the face of the run it leaves");
  const branch2 = out2 ? endAt(out2.meeting, hostLevel.elevationMm) : null;
  const second = branch2 ? oppositeAt(host, hosted, at.outward) : null;
  if (out2) {
    if (!branch2 || !second) return fail("its second branch doesn't meet the end of the run joined to it");
    if (branch2.segment.id === host.id || branch2.segment.systemId !== host.systemId) return fail("its second branch joins the run it sits on, or a run of another system");
    if (hosted.face) return fail("it has two branches, and only branches from the sides of a run share one fitting");
    if (!fits(branch2)) return fail(rules.branchMayEqualTrunk ? "its second branch is larger than the run it leaves" : "its second branch does not fit on the face of the run it leaves");
    if (dist3(second.branch, branch2.at) > MEET_MM || !leavesOpening(branch, at.outward) || !leavesOpening(branch2, second.outward)) return fail("it has two branches that don't leave opposite sides of the run at one point");
  }
  const name = p.name?.trim() ?? "";
  // The file has one type for every branch fitting: its name says which when it is one of this system's own words, else the system's usual one.
  const shape = BRANCH_SHAPES.find((type) => fittingLabel(type, rules, branch.segment.size).toLowerCase() === name.toLowerCase()) ?? rules.branch;
  const portName = out.port.name?.trim() ?? "";
  const sizes = branch2 ? [branch.segment.size, branch2.segment.size] : [branch.segment.size];
  const make = fileMake(p, { fittingType: shape, domain: host.domain, sizes, main: host.size, systemKind: system.systemKind, ...angle });
  const record: RunFitting = {
    ...fittingBase(ctx, p, hostLevel, host, system),
    fittingType: shape,
    label: (name || fittingLabel(shape, rules, branch.segment.size)).slice(0, 120),
    position: at.onAxis,
    ports: [
      { id: branch2 ? "branch" : ID_WORD.test(portName) ? portName : "branch", position: at.branch, direction: at.outward, size: branch.segment.size, link: { elementId: branch.segment.id, port: branch.end } },
      ...(branch2 && second ? [{ id: OPPOSITE_BRANCH_PORT, position: second.branch, direction: second.outward, size: branch2.segment.size, link: { elementId: branch2.segment.id, port: branch2.end } }] : []),
    ],
    ...angle,
    host: hosted.angleDeg === undefined ? hosted : { ...hosted, dir: { x: at.outward.x, y: at.outward.y } },
    ...(make ? { family: make.family.id, ...(make.params ? { params: make.params } : {}) } : {}),
  };
  return { ok: true, records: [record] };
}

const NOT_READ_KIND = "it is a kind of fitting that isn't read from the file yet";

/** The inline make an add-on in force has under one of these names that can sit on this run; or why none can. */
function inlineFamily(names: readonly string[], run: RunSegment, system: MepSystem): FittingFamily | string {
  const wanted = new Set(names.map((n) => n.toLowerCase()));
  const named = fittingFamilies().filter((f) => wanted.has(f.name.toLowerCase()) && f.fittingTypes.includes(INLINE_ITEM));
  const fit = { fittingType: INLINE_ITEM, domain: run.domain, sizes: [run.size], systemKind: system.systemKind };
  const family = named.find((f) => familyMismatch(f, fit) === null);
  if (family) return family;
  const [first] = named;
  if (first) return `it can't sit on the run it is on: ${familyMismatch(first, fit) ?? ""}`;
  return `it sits inline on a run, but no inline item the add-ons in force make is called ${names[0] ?? "what the file calls it"}`;
}

/**
 * An inline item (the run stays one piece through it). The file says which run and where by a connection point on
 * that run at each face of the item, between the run's ends, joined to the item's own: the item sits halfway between
 * them, on that run's centre line. Its make is the add-on family the file names it after; the settings that family
 * gives the run when an item is placed on it apply. Null when the item's openings don't all meet one run's side: it is
 * some other kind of fitting.
 */
function inlineItem(p: ImportProduct, ctx: ImportRuleContext, level: Level): ImportRuleResult | null {
  const faces: Array<{ readonly port: ImportPort; readonly meeting: RunMeeting; readonly s: number }> = [];
  let extraJoinOnPort = false;
  let missingJoinTarget = false;
  for (const port of p.ports) {
    const joins = ctx.joinedTo(port);
    if (port.connectedTo.length > joins.length) missingJoinTarget = true;
    if (joins.length > 1) extraJoinOnPort = true;
    for (const far of joins) {
      if (!ctx.converted(far.product.sourceId)) return fail("something it joins stays on the linked model");
      const meeting = runMeeting(ctx, level, port, far);
      if (typeof meeting === "string") return null;
      const s = alongSide(meeting);
      if (s === null) return null;
      faces.push({ port, meeting, s });
    }
  }
  const [a, b] = faces;
  if (!a) return null;
  if (missingJoinTarget) return fail("something it joins stays on the linked model");
  const run = a.meeting.segment;
  if (faces.some((f) => f.meeting.segment.id !== run.id)) return fail("the file puts it on the side of more than one run");
  if (p.ports.length > 2) return fail("the file gives it more than two openings, and an inline item has two");
  if (extraJoinOnPort) return fail("one of its openings joins more than one thing");
  if (p.ports.length !== 2 || faces.length !== 2 || !b || a.port === b.port || a.port.id === b.port.id) {
    return fail("it sits inline on a run, and the file joins only one of its faces to that run");
  }
  if (ctx.fields.domain !== undefined && ctx.fields.domain !== run.domain) return fail(`${ctx.cls.label} doesn't take the kind of run it sits on`);
  const system = systemOfRun(ctx, a.meeting);
  if (typeof system === "string") return fail(system);
  const names = [p.objectType?.trim() ?? "", p.name?.trim() ?? ""].filter((n) => n !== "");
  // The make the file names, with the settings it gives; else the inline make the file's name for it says, with its own.
  const named = p.fittingMake ? fittingFamily(p.fittingMake.family) : null;
  const make = named ? fileMake(p, { fittingType: INLINE_ITEM, domain: run.domain, sizes: [run.size], systemKind: system.systemKind }, pipeParams(named, run.size, undefined)) : null;
  const family = make?.family ?? inlineFamily(names, run, system);
  if (typeof family === "string") return fail(family);
  // Its place follows the run, so it is on the run's level and its heights are from that floor.
  const hostLevel = ctx.level(a.meeting.product) ?? level;
  const s = Math.round(((a.s + b.s) / 2) * 1000) / 1000;
  const params = make ? (make.params ?? {}) : resolveParams(family, pipeParams(family, run.size, undefined));
  const record: RunFitting = {
    ...fittingBase(ctx, p, hostLevel, run, system),
    fittingType: INLINE_ITEM,
    label: (names[0] ?? family.name).slice(0, 120),
    position: hostedPoints(run, s, 1).onAxis,
    ports: [],
    host: { segmentId: run.id, s, side: 1 },
    family: family.id,
    params,
  };
  if (run.domain === "pipe") {
    const joint = jointIssue(family, params, run.size);
    if (joint) return fail(`it can't sit on the run it is on: ${joint}`);
    const checkRun: RunSegment = { ...run, branches: [record.id] };
    const checkElements: Readonly<Record<string, BimElement>> = { [run.id]: checkRun, [system.id]: system, [record.id]: record };
    const acc = accessoryIssue(checkElements, record);
    if (acc) return fail(`it can't sit on the run it is on: ${acc}`);
    const issues: RunIssue[] = [];
    hostedPipeIssues(checkElements, checkRun, issues);
    if (issues.length > 0) return fail(`its ${make ? "" : "default "}length doesn't fit on the run where the file places it`);
  }
  return { ok: true, records: [record] };
}

/**
 * A fitting on converted runs, read from what the file joins its openings to. Between runs at a point: a bend, a
 * transition or an end cap. On the side of a run: a branch fitting. Inline on a run: an item the run stays one piece
 * through (a make the file names). It links to the straight pieces; the plan writes the links back on them
 * (`joins.ts`). Its make (the library family) and settings are the ones the file names, where a make in force fits it
 * (`fileMake`); else a bend's, a transition's, a cap's or a branch's is the system's default.
 */
const runFitting: ImportRuleDef = {
  id: "kernel.run_fitting",
  label: "Fittings on converted runs",
  forKinds: ["run_fitting"],
  order: 20,
  convert(p, ctx) {
    const level = needLevel(ctx, p);
    if (typeof level === "string") return fail(level);
    const type = p.predefinedType ?? "";
    // IFC has no OBSTRUCTION member for a cable carrier. Our exporter preserves that token as
    // ObjectType. Only recognise this fallback with an explicit make that the library confirms.
    const namedCap = p.entity === "IfcCableCarrierFitting" && type === "USERDEFINED" && p.objectType === "OBSTRUCTION"
      && p.fittingMake && fittingFamily(p.fittingMake.family)?.fittingTypes.includes(CAP_SHAPE);
    const shape = namedCap ? CAP_SHAPE : POINT_FITTINGS[type];
    if (!shape && type !== BRANCH_FITTING) return inlineItem(p, ctx, level) ?? fail(NOT_READ_KIND);
    if (p.ports.every((port) => ctx.joinedTo(port).length === 0)) return fail("the file doesn't say what its openings join");
    return shape ? pointFitting(p, ctx, level, shape) : branchFitting(p, ctx, level);
  },
};

function isPartCategory(v: unknown): v is PartCategory {
  return typeof v === "string" && (PART_CATEGORIES as readonly string[]).includes(v);
}

interface PartSeat {
  /** The part's insertion point in the host frame, and its turn about the vertical. */
  readonly origin: ImportPoint;
  readonly rotationDeg: number;
  /** Its shape's box from that point, along the part's own axes. */
  readonly box: { readonly min: ImportPoint; readonly max: ImportPoint };
  /** The part's own axes in the host frame (unit vectors): what is at that point is measured along these. */
  readonly axes: { readonly x: ImportPoint; readonly y: ImportPoint; readonly z: ImportPoint };
  /** Whether that is the file's own placement, and why not when the file had one, for the report. */
  readonly own: boolean;
  readonly why: string | null;
}

/** How near the vertical a product's own z axis must be to count as upright (cosine; about 0.03°). */
const UPRIGHT_COS = 1 - 1e-7;
const MESH_UPRIGHT_COS = 1 - 1e-12;
/** How far outside its shape's plan box an insertion point may be and still be the part's point, mm. */
const SEAT_REACH_MM = 1;

/**
 * Where a part sits and how its box hangs off that point. The file's own
 * placement when it is one a part can have: upright (a part turns about the
 * vertical only) and within its shape in plan (a part is found, picked and
 * roomed by its point). Otherwise the middle of the world box, not turned,
 * as the box around the product.
 */
function partSeat(p: ImportProduct, world: { readonly min: ImportPoint; readonly max: ImportPoint }, mode: "unclassed" | "generic" | "approximate"): PartSeat {
  const boxed = (why: string | null): PartSeat => {
    const origin = { x: (world.min.x + world.max.x) / 2, y: (world.min.y + world.max.y) / 2, z: world.min.z };
    return { origin, rotationDeg: 0, own: false, why, axes: HOST_AXES, box: { min: { x: world.min.x - origin.x, y: world.min.y - origin.y, z: 0 }, max: { x: world.max.x - origin.x, y: world.max.y - origin.y, z: world.max.z - origin.z } } };
  };
  const own = p.placement;
  if (!own?.bounds) return boxed(null);
  if (own.zAxis.z < UPRIGHT_COS) return boxed("it is tilted in the file, so it came in upright, as the box around it");
  const { min, max } = own.bounds;
  if (mode !== "unclassed" && (min.x > SEAT_REACH_MM || max.x < -SEAT_REACH_MM || min.y > SEAT_REACH_MM || max.y < -SEAT_REACH_MM)) return boxed("its insertion point is away from its shape in the file, so it sits at the middle of its box, not turned");
  const angle = (Math.atan2(own.xAxis.y, own.xAxis.x) * 180) / Math.PI;
  const deg = mode === "approximate" ? Math.round(angle * 1000) / 1000 : angle;
  const { xAxis: x, zAxis: z } = own;
  const y = { x: z.y * x.z - z.z * x.y, y: z.z * x.x - z.x * x.z, z: z.x * x.y - z.y * x.x };
  return { origin: own.origin, rotationDeg: ((deg % 360) + 360) % 360, box: own.bounds, own: true, why: null, axes: { x, y, z } };
}

/**
 * A seat for a box of no class (`takesUnclassed`): at the middle of the bottom of its box, along the same axes, its
 * size kept to the precision of the frame calculation. Boxes of one file type and size then share one part type wherever the file put their
 * insertion points, and the box stands where it did.
 */
function boxSeat(seat: PartSeat): PartSeat {
  const { min, max } = seat.box;
  const [cx, cy] = [(min.x + max.x) / 2, (min.y + max.y) / 2];
  const { x, y, z } = seat.axes;
  const origin = { x: seat.origin.x + x.x * cx + y.x * cy + z.x * min.z, y: seat.origin.y + x.y * cx + y.y * cy + z.y * min.z, z: seat.origin.z + x.z * cx + y.z * cy + z.z * min.z };
  const size = { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z };
  return { ...seat, origin, box: { min: { x: -size.x / 2, y: -size.y / 2, z: 0 }, max: { x: size.x / 2, y: size.y / 2, z: size.z } } };
}

/** The exact box read from a product's shape (`boxFromEvidence`), turned nearest the file's own turn (`fileTurnDeg`). */
function productBox(p: ImportProduct) {
  return boxFromEvidence(p.geometry, fileTurnDeg(p));
}

/**
 * A seat for an exact box read from its shape (`productBox`): at the middle of its bottom, turned as its sides
 * are, the turn nearest the file's own so copies placed alike share a type. "tilted": a box not level and plumb.
 */
function evidenceSeat(p: ImportProduct): PartSeat | "tilted" | null {
  const found = productBox(p);
  if (found === null || found === "tilted") return found;
  const a = (found.rotationDeg * Math.PI) / 180;
  const { x, y, z } = found.size;
  return {
    origin: found.origin,
    rotationDeg: found.rotationDeg,
    own: true,
    why: null,
    axes: { x: { x: Math.cos(a), y: Math.sin(a), z: 0 }, y: { x: -Math.sin(a), y: Math.cos(a), z: 0 }, z: { x: 0, y: 0, z: 1 } },
    box: { min: { x: -x / 2, y: -y / 2, z: 0 }, max: { x: x / 2, y: y / 2, z } },
  };
}

/** The file's turn for a product: its placement's x axis, or its z axis where the x axis stands upright (a bar placed along its length). */
function fileTurnDeg(p: ImportProduct): number {
  const own = p.placement;
  const hint = [own?.xAxis, own?.zAxis].find((v) => v && Math.hypot(v.x, v.y) > 0.5);
  return hint ? (Math.atan2(hint.y, hint.x) * 180) / Math.PI : 0;
}

const HOST_AXES: PartSeat["axes"] = { x: { x: 1, y: 0, z: 0 }, y: { x: 0, y: 1, z: 0 }, z: { x: 0, y: 0, z: 1 } };

/** Whether a part type made here is this solid with these connectors: the same shape from its own point, the same connection points. */
function hasShape(type: PartTypeElement, solids: readonly PartPrimitive[], connectors: readonly PartConnector[], meshDigest?: string): boolean {
  const own = type.definition.geometry;
  if ((meshFileBodyOf(type.definition)?.contentHash) !== meshDigest) return false;
  return own.length === solids.length && own.every((g, i) => shapeKey(g) === shapeKey(solids[i]!)) && connectorsKey(type.definition.connectors) === connectorsKey(connectors);
}

/** A solid as text, every number as stored: two part types match only when theirs are the same. */
function shapeKey(solid: PartPrimitive): string {
  if (solid.kind === "box") return `box:${solid.center.join(",")}:${solid.size.join(",")}`;
  if (solid.kind === "cylinder") return `cylinder:${solid.axis}:${solid.center.join(",")}:${solid.radius}:${solid.height}`;
  const along = solid.kind === "oriented_extrusion" ? `@${solid.axis.join(",")}` : "";
  return `extrusion${along}:${solid.z}:${solid.height}:${solid.profile.map((p) => p.join(",")).join(";")}`;
}

/** How near a piece's push must be to plumb, or to level along the part, to be stored as upright or along that axis (cosine). */
const PIECE_AXIS_COS = 1 - 1e-12;
/** A piece's direction is stored to this many places: a turn noise below it doesn't split copies into two part types. */
const PIECE_AXIS_PLACES = 1e9;

/**
 * A part of several exact solids, from the product's pieces (`ImportGeometry.pieces`): at the middle of the bottom of
 * the box around them, turned the file's own way, each piece an upright or directed prism or a cylinder from that
 * point. Every piece must be one; a text says which isn't, and then none comes in (never part of a product).
 */
function piecesSeat(p: ImportProduct): { readonly seat: PartSeat; readonly size: ImportPoint; readonly solids: PartPrimitive[] } | string {
  const pieces = p.geometry.pieces ?? [];
  const which = () => (pieces.length > 1 ? `one of its ${pieces.length} pieces is ` : "it is drawn as ");
  const rotationDeg = ((fileTurnDeg(p) % 360) + 360) % 360;
  const a = (rotationDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const turned = (q: ImportPoint): ImportPoint => ({ x: c * q.x + s * q.y, y: c * q.y - s * q.x, z: q.z });
  const b = p.geometry.bounds;
  if (!b) return SIZE_UNREAD;
  // Measure from a point near the shape, so survey coordinates don't swamp a thin piece.
  const anchor = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2, z: b.min.z };
  const near = (q: ImportPoint) => turned({ x: q.x - anchor.x, y: q.y - anchor.y, z: q.z - anchor.z });
  const solids: { readonly found: Exclude<ReturnType<typeof solidFromPiece>, string> }[] = [];
  for (const piece of pieces) {
    const found = solidFromPiece(piece, near);
    if (typeof found === "string") return `${which()}${found}`;
    solids.push({ found });
  }
  // Every piece's own corners bound the part (`bounds` is the reader's box, which a sampled circle can overstate).
  let lo = { x: Infinity, y: Infinity, z: Infinity }, hi = { x: -Infinity, y: -Infinity, z: -Infinity };
  const grow = (q: ImportPoint) => {
    lo = { x: Math.min(lo.x, q.x), y: Math.min(lo.y, q.y), z: Math.min(lo.z, q.z) };
    hi = { x: Math.max(hi.x, q.x), y: Math.max(hi.y, q.y), z: Math.max(hi.z, q.z) };
  };
  for (const { found } of solids) for (const q of pieceCorners(found)) grow(q);
  if (![lo.x, lo.y, lo.z, hi.x, hi.y, hi.z].every(Number.isFinite)) return SIZE_UNREAD;
  const mid = { x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2, z: lo.z };
  const out: PartPrimitive[] = [];
  for (const { found } of solids) {
    const o = { x: found.origin.x - mid.x, y: found.origin.y - mid.y, z: found.origin.z - mid.z };
    const ax = found.axis;
    if (found.kind === "cylinder") {
      const centre = [unitPart(o.x + (ax.x * found.length) / 2), unitPart(o.y + (ax.y * found.length) / 2), unitPart(o.z + (ax.z * found.length) / 2)] as [number, number, number];
      const axis = ax.z >= PIECE_AXIS_COS ? "z" : Math.abs(ax.x) >= PIECE_AXIS_COS ? "x" : Math.abs(ax.y) >= PIECE_AXIS_COS ? "y" : null;
      if (!axis) return `${which()}a round bar at a slant to the part, and a part here keeps a round bar only upright, along or across it`;
      out.push({ kind: "cylinder", center: centre, radius: found.radius, height: found.length, axis });
      continue;
    }
    if (ax.z >= PIECE_AXIS_COS) {
      // Upright: its outline in plan from the part's point, placed through the frame it was read in. For a plumb push
      // that is across +x, up +y; a push a hair off plumb can be read with across +y, and is still stored upright.
      const { across, up } = pieceFrame(ax);
      out.push({ kind: "extrusion", profile: found.profile.map((q) => [unitPart(o.x + across.x * q.x + up.x * q.y), unitPart(o.y + across.y * q.x + up.y * q.y)]), z: unitPart(o.z), height: found.length });
      continue;
    }
    const axis: [number, number, number] = [Math.round(ax.x * PIECE_AXIS_PLACES) / PIECE_AXIS_PLACES + 0, Math.round(ax.y * PIECE_AXIS_PLACES) / PIECE_AXIS_PLACES + 0, Math.round(ax.z * PIECE_AXIS_PLACES) / PIECE_AXIS_PLACES + 0];
    const f = orientedExtrusionFrame(axis);
    if (!f) return `${which()}${PIECE_SLANT}`;
    // Its corners from the part's point, read back in the frame the stored direction gives.
    const [across, up] = [{ x: f.y[0], y: f.y[1], z: f.y[2] }, { x: f.z[0], y: f.z[1], z: f.z[2] }];
    const own = pieceFrame(ax);
    const corner = (q: Vec2): ImportPoint => ({ x: o.x + own.across.x * q.x + own.up.x * q.y, y: o.y + own.across.y * q.x + own.up.y * q.y, z: o.z + own.across.z * q.x + own.up.z * q.y });
    const profile = found.profile.map((q): [number, number] => {
      const w = corner(q);
      return [unitPart(along(w, across)), unitPart(along(w, up))];
    });
    out.push({ kind: "oriented_extrusion", profile, z: unitPart(along(o, { x: f.x[0], y: f.x[1], z: f.x[2] })), height: found.length, axis });
  }
  const origin = { x: anchor.x + c * mid.x - s * mid.y, y: anchor.y + s * mid.x + c * mid.y, z: anchor.z + mid.z };
  const size = { x: unitPart(hi.x - lo.x), y: unitPart(hi.y - lo.y), z: unitPart(hi.z - lo.z) };
  const seat: PartSeat = {
    origin,
    rotationDeg,
    own: true,
    why: null,
    axes: { x: { x: c, y: s, z: 0 }, y: { x: -s, y: c, z: 0 }, z: { x: 0, y: 0, z: 1 } },
    box: { min: { x: lo.x - mid.x, y: lo.y - mid.y, z: 0 }, max: { x: hi.x - mid.x, y: hi.y - mid.y, z: hi.z - mid.z } },
  };
  return { seat, size, solids: out };
}

const PIECE_SLANT = "a prism that couldn't be turned into the part's frame";

/** The outline's own axes for a piece pushed along `axis`, as `solidFromPiece` reads them (`PieceSolid`). */
function pieceFrame(ax: ImportPoint): { readonly across: ImportPoint; readonly up: ImportPoint } {
  const plan = Math.hypot(ax.x, ax.y);
  const across = plan > 1e-6 ? { x: -ax.y / plan, y: ax.x / plan, z: 0 } : { x: 1, y: 0, z: 0 };
  return { across, up: { x: ax.y * across.z - ax.z * across.y, y: ax.z * across.x - ax.x * across.z, z: ax.x * across.y - ax.y * across.x } };
}

/** A proved piece's corners, in the frame it was read in. */
function pieceCorners(found: Exclude<ReturnType<typeof solidFromPiece>, string>): ImportPoint[] {
  const ax = found.axis;
  const { across, up } = pieceFrame(ax);
  const ring = found.kind === "prism" ? found.profile : Array.from({ length: 64 }, (_, k) => ({ x: found.radius * Math.cos((k * Math.PI) / 32), y: found.radius * Math.sin((k * Math.PI) / 32) }));
  return [0, found.length].flatMap((t) => ring.map((q) => ({
    x: found.origin.x + across.x * q.x + up.x * q.y + ax.x * t,
    y: found.origin.y + across.y * q.x + up.y * q.y + ax.y * t,
    z: found.origin.z + across.z * q.x + up.z * q.y + ax.z * t,
  })));
}

/** Framing a generic model doesn't lay down: steel comes in as its own beams, columns and members. */
const FRAMING = /^Ifc(Beam|Column|Member)(StandardCase)?$/i;

/**
 * A seat for an exact upright prism or cylinder read from its shape (`prismFromEvidence`): at the middle of the bottom
 * of its plan box, at the file's own turn, so copies placed alike share a type. A prism lying level is its upright
 * extrusion stood on its side (`mount`). A text: why it can't come in.
 */
function prismSeat(p: ImportProduct): { readonly seat: PartSeat; readonly size: ImportPoint; readonly solid: PartPrimitive; readonly mount?: "on_side" } | string | null {
  const found = prismFromEvidence(p.geometry, fileTurnDeg(p));
  if (found === null || typeof found === "string") return found;
  if (found.lying && FRAMING.test(p.entity)) return LYING_FRAMING;
  const a = (found.rotationDeg * Math.PI) / 180;
  const { height, shape } = found;
  const xs = shape.kind === "cylinder" ? [-shape.radius, shape.radius] : shape.profile.map((q) => q.x);
  const ys = shape.kind === "cylinder" ? [-shape.radius, shape.radius] : shape.profile.map((q) => q.y);
  const box = { min: { x: Math.min(...xs), y: Math.min(...ys), z: 0 }, max: { x: Math.max(...xs), y: Math.max(...ys), z: height } };
  const [ex, ey] = [{ x: Math.cos(a), y: Math.sin(a), z: 0 }, { x: -Math.sin(a), y: Math.cos(a), z: 0 }];
  const seat: PartSeat = {
    origin: found.origin,
    rotationDeg: found.rotationDeg,
    own: true,
    why: null,
    // The type's own axes in the host: stood on its side, its x is up, its y across and its z back along the part's x.
    axes: found.lying ? { x: { x: 0, y: 0, z: 1 }, y: ey, z: { x: -ex.x, y: -ex.y, z: 0 } } : { x: ex, y: ey, z: { x: 0, y: 0, z: 1 } },
    box,
  };
  const size = { x: Math.round((box.max.x - box.min.x) * 1e6) / 1e6, y: Math.round((box.max.y - box.min.y) * 1e6) / 1e6, z: height };
  const solid: PartPrimitive = shape.kind === "cylinder"
    ? { kind: "cylinder", center: [0, 0, Math.round((height / 2) * 1e6) / 1e6], radius: shape.radius, height, axis: "z" }
    : { kind: "extrusion", profile: shape.profile.map((q) => [q.x, q.y]), z: 0, height };
  return { seat, size, solid, ...(found.lying ? { mount: "on_side" as const } : {}) };
}

/** A part type's connectors as one text, whatever order they are in: two products of one file type share a part type only while theirs match. */
function connectorsKey(connectors: readonly PartConnector[]): string {
  return connectors.map((c) => JSON.stringify(c)).sort().join("|");
}

/** The system kind a connector takes when nothing says what it carries (the registry's own row). */
const UNKNOWN_SYSTEM_KIND = "other";
/** Which way the file says a port's system flows through it, seen from the part. */
const FLOW_DIRECTIONS: Readonly<Record<string, NonNullable<PartConnector["flowDirection"]>>> = { SINK: "in", SOURCE: "out", SOURCEANDSINK: "bidirectional" };

const NO_POSITION = "no position in the file";
const NO_KIND = "nothing in the file says what it connects to";

const along = (v: ImportPoint, axis: ImportPoint): number => v.x * axis.x + v.y * axis.y + v.z * axis.z;
/** A host-frame vector along the part's own axes. */
const inSeat = (seat: PartSeat, v: ImportPoint): ImportPoint => ({ x: along(v, seat.axes.x), y: along(v, seat.axes.y), z: along(v, seat.axes.z) });
/** A number to a millionth, never -0: a unit vector read through a turned frame, or a size through a unit conversion, comes out the same every time. */
const unitPart = (n: number): number => Math.round(n * 1e6) / 1e6 + 0;

/** A host-frame direction along the part's own axes, as a unit vector; null when it isn't a direction (no length, not a number). */
function seatDirection(seat: PartSeat, v: ImportPoint | null | undefined): [number, number, number] | null {
  if (!v) return null;
  const d = inSeat(seat, v);
  const length = Math.hypot(d.x, d.y, d.z);
  if (!(length > 1e-9) || !Number.isFinite(length)) return null;
  return [unitPart(d.x / length), unitPart(d.y / length), unitPart(d.z / length)];
}

/**
 * Out of the nearest side of the part's box, for a connection point the file gives no facing: the side it is on, or
 * nearest to (the underside, then the top, then the sides, when it is as near to two).
 */
function nearestSide(box: PartSeat["box"], at: ImportPoint): [number, number, number] {
  const sides: readonly (readonly [number, [number, number, number]])[] = [
    [box.min.z - at.z, [0, 0, -1]],
    [at.z - box.max.z, [0, 0, 1]],
    [box.min.y - at.y, [0, -1, 0]],
    [at.y - box.max.y, [0, 1, 0]],
    [box.min.x - at.x, [-1, 0, 0]],
    [at.x - box.max.x, [1, 0, 0]],
  ];
  // How far outside each side it is (negative: inside, by how far): the greatest is the side it is beyond, or nearest.
  let best = sides[0] ?? [0, [0, 0, -1]];
  for (const side of sides) if (side[0] > best[0] + 1e-6) best = side;
  return best[1];
}

/**
 * The registered system kind among `rows` that a port's name names, when just one fits best: the most of the name's
 * words in its label, then the fewest other words there ("Return" picks the return of a supply and return pair).
 */
function rowNamed(rows: readonly ServiceRow[], name: string): ServiceRow | null {
  const words = new Set(name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  const scored = rows
    .map((row) => {
      const label = row.label.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      const said = label.filter((w) => words.has(w)).length;
      return { row, said, score: said * 100 - (label.length - said) };
    })
    .sort((a, b) => b.score - a.score);
  const [first, second] = scored;
  return first && first.said > 0 && first.score !== second?.score ? first.row : null;
}

interface PortKind {
  readonly domain: string;
  readonly systemKind: string;
  /** Set when the file's word fits several kinds and nothing picked one: the kinds it could be, the one taken first. */
  readonly among?: readonly ServiceRow[];
}

/**
 * What a port connects to and what it carries. The file's own words first (its connector and system type); a port
 * that says neither takes them from the system the file puts its product in. A reason when nothing says, or when no
 * add-on here draws that kind of connection.
 */
function portKind(ctx: ImportRuleContext, p: ImportProduct, port: ImportPort): PortKind | string {
  const registry = activeServiceRegistry();
  const stated = port.domain ?? null;
  // A routing profile describes the path, not what a device opening carries.
  const fits = (row: ServiceRow): boolean => row.asSystem && !row.routeProfile && row.connector !== "none" && (stated === null || row.connector === stated);
  // The system type the file gives the port; failing that, the systems the file puts the product in.
  let rows = port.systemType ? registry.rows.filter((row) => fits(row) && row.ifc.system === "IfcDistributionSystem" && row.ifc.predefinedType === port.systemType) : [];
  // An explicit id must agree with both the domain and the classification.
  // Never reinterpret conflicting or unavailable services from display text.
  if (port.systemKind !== undefined) {
    const row = rows.find((candidate) => candidate.id === port.systemKind);
    if (row) return { domain: row.connector, systemKind: row.id };
    return stated && ([...BUILTIN_CONNECTOR_IDS, ...registry.connectorIds] as readonly string[]).includes(stated)
      ? { domain: stated, systemKind: UNKNOWN_SYSTEM_KIND } : NO_KIND;
  }
  // A shared IFC classification alone does not imply a specialized service.
  // Prefer its explicit qualifiers over a generic word like "bus" or "power".
  if (rows.length > 1 && rows.some(row => row.ifc.portKeywords?.length)) {
    const words = new Set((port.name ?? "").toLowerCase().split(/[^a-z0-9]+/));
    const qualified = rows.filter(row => row.ifc.portKeywords?.some(word => words.has(word.toLowerCase())));
    rows = qualified.length ? qualified : rows.filter(row => !row.ifc.portKeywords?.length);
  }
  const exact = rows.length > 0;
  const fromGroups = (): ServiceRow[] => {
    const found = new Set<ServiceRow>();
    for (const id of p.groupIds) {
      const group = ctx.group(id);
      const row = group ? systemRowOf(group, stated) : null;
      if (row && fits(row)) found.add(row);
    }
    return [...found];
  };
  if (!exact) rows = fromGroups();
  const connectors = [...new Set(rows.map((row) => row.connector))];
  const domain = stated ?? (connectors.length === 1 ? (connectors[0] ?? null) : null);
  if (domain === null) return NO_KIND;
  if (!([...BUILTIN_CONNECTOR_IDS, ...registry.connectorIds] as readonly string[]).includes(domain)) return `no add-on here draws that kind of connection ("${domain}")`;
  const [only, ...more] = rows;
  let picked = only && more.length === 0 ? only : rowNamed(rows, port.name ?? "");
  if (!picked && exact && more.length > 0) {
    const narrowed = fromGroups().filter((row) => rows.includes(row));
    if (narrowed.length === 1) picked = narrowed[0] ?? null;
  }
  if (picked) return { domain, systemKind: picked.id };
  // The file's own word fits several kinds: the first is taken, and the report says so. Kinds guessed from a system fit none surely enough to take.
  return exact && only ? { domain, systemKind: only.id, among: rows } : { domain, systemKind: UNKNOWN_SYSTEM_KIND };
}

interface PortsRead {
  readonly connectors: PartConnector[];
  /** Source port id -> imported connector id on the part type, for resolving co-located ports during join planning. */
  readonly byPort: ReadonlyMap<string, string>;
  /** Why ports weren't brought in, each with how many. */
  readonly left: ReadonlyMap<string, number>;
  /** How many face out of the nearest side of the box, the file not saying which way they face. */
  readonly facedBySide: number;
  /** Notes about what a connector carries, where the file's word fits several kinds. */
  readonly unsure: readonly string[];
}

/**
 * A product's ports as its part type's connectors: each at its point and facing its way along the part's own axes,
 * with what it connects to and carries, its opening's size and which way its system flows, where the file says.
 * A port with no position, or that nothing says the kind of, isn't brought in; the reason is counted.
 */
function partConnectors(ctx: ImportRuleContext, p: ImportProduct, seat: PartSeat): PortsRead {
  const left = new Map<string, number>();
  const leave = (reason: string) => left.set(reason, (left.get(reason) ?? 0) + 1);
  const read: Array<{ port: ImportPort; kind: PortKind; at: ImportPoint }> = [];
  for (const port of p.ports) {
    const { position } = port;
    if (!position || ![position.x, position.y, position.z].every(Number.isFinite)) {
      leave(NO_POSITION);
      continue;
    }
    const kind = portKind(ctx, p, port);
    if (typeof kind === "string") {
      leave(kind);
      continue;
    }
    const local = inSeat(seat, { x: position.x - seat.origin.x, y: position.y - seat.origin.y, z: position.z - seat.origin.z });
    read.push({ port, kind, at: { x: steady(local.x), y: steady(local.y), z: steady(local.z) } });
  }
  // A port's name is its connector's id where it is a name of its own; one with none, or with another's, is numbered in order of place, so the file's order doesn't matter.
  const slug = (port: ImportPort): string => (port.name ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  const names = new Map<string, number>();
  for (const { port } of read) names.set(slug(port), (names.get(slug(port)) ?? 0) + 1);
  const byPlace = [...read].sort((a, b) => a.at.x - b.at.x || a.at.y - b.at.y || a.at.z - b.at.z || (a.port.id < b.port.id ? -1 : 1));
  const used = new Set([...names].filter(([name, count]) => name !== "" && count === 1).map(([name]) => name));
  const ids = new Map<ImportPort, string>();
  byPlace.forEach(({ port }, i) => {
    let id = slug(port);
    if (id === "" || names.get(id) !== 1) {
      id = `port_${i + 1}`;
      while (used.has(id)) id = `${id}_`.slice(-40);
      used.add(id);
    }
    ids.set(port, id);
  });

  const connectors: PartConnector[] = [];
  const byPort = new Map<string, string>();
  const unsure = new Map<string, { kinds: string[]; labels: string[] }>();
  let facedBySide = 0;
  for (const { port, kind, at } of read) {
    if (connectors.length >= PART_CONNECTOR_LIMIT) {
      leave(`a part here takes ${PART_CONNECTOR_LIMIT} at most`);
      continue;
    }
    const stated = seatDirection(seat, port.direction);
    const direction = stated ?? nearestSide(seat.box, at);
    const size = port.size;
    const across = size?.shape === "rect" ? seatDirection(seat, port.across) : null;
    const flowDirection = FLOW_DIRECTIONS[port.flow ?? ""];
    // Bad optional metadata must not discard a port's independently valid size or ratings.
    const values = port.values && connectorValuesSchema.safeParse(port.values);
    const own = {
      ...(values?.success ? { values: values.data } : {}),
      id: ids.get(port),
      label: port.name?.trim().slice(0, 80) || `Connection ${byPlace.findIndex((r) => r.port === port) + 1}`,
      domain: kind.domain,
      systemKind: kind.systemKind,
      position: [at.x, at.y, at.z],
      direction,
      shape: size?.shape ?? "none",
      // An opening keeps the size the file gives it (31.75 mm is a size of its own, not 31.8): only the noise of a unit conversion is taken off.
      ...(size?.shape === "rect" ? { width: unitPart(size.width), height: unitPart(size.height) } : size?.shape === "round" ? { diameter: unitPart(size.diameter) } : {}),
      ...(flowDirection ? { flowDirection } : {}),
      // The width's direction completes a rectangular opening's frame; one not square to the way it faces says nothing.
      ...(across && Math.abs(across[0] * direction[0] + across[1] * direction[1] + across[2] * direction[2]) < 0.01 ? { widthAxis: across } : {}),
    };
    // The numbers the file rates it at go on the connector's own fields; where the connector can't take them, it comes in without.
    const rated = connectorSchema.safeParse({ ...port.rated, ...own });
    const made = rated.success ? rated : connectorSchema.safeParse(own);
    if (!made.success) {
      leave("it couldn't be read");
      continue;
    }
    connectors.push(made.data);
    byPort.set(port.id, made.data.id);
    if (!stated) facedBySide += 1;
    if (kind.among) {
      const kinds = kind.among.map((row) => row.label.toLowerCase());
      const key = kinds.join("|");
      unsure.set(key, { kinds, labels: [...(unsure.get(key)?.labels ?? []), made.data.label] });
    }
  }
  const notes = [...unsure.values()].map(({ kinds, labels }) => {
    const one = labels.length === 1;
    const named = labels.slice(0, UNSURE_NAMES_SHOWN).map((label) => `"${label}"`);
    if (labels.length > UNSURE_NAMES_SHOWN) named.push(`${labels.length - UNSURE_NAMES_SHOWN} more`);
    const which = named.length === 1 ? named.join("") : `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`;
    return `the file doesn't say whether ${which} ${one ? "carries" : "carry"} ${kinds.slice(0, -1).join(", ")} or ${kinds[kinds.length - 1]}, so ${one ? "it was" : "they were"} brought in as ${kinds[0]}; change ${one ? "it" : "them"} on the type if that is wrong`;
  });
  return { connectors, byPort, left, facedBySide, unsure: notes };
}

/** Per-plan map of source product id -> (source port id -> imported connector id), keyed on the plan's `joinedTo` closure. */
const partPortMaps = new WeakMap<object, Map<string, ReadonlyMap<string, string>>>();

function rememberPartPorts(scope: object, productSourceId: string, byPort: ReadonlyMap<string, string>): void {
  let perProduct = partPortMaps.get(scope);
  if (!perProduct) {
    perProduct = new Map();
    partPortMaps.set(scope, perProduct);
  }
  perProduct.set(productSourceId, byPort);
}

/**
 * Look up the connector id built by `kernel.part` for a source port in the current plan.
 * Returns `undefined` when the part was converted by another rule (caller falls back to position matching).
 */
export function importedPartPortId(scope: object, productSourceId: string, portId: string): string | null | undefined {
  const byPort = partPortMaps.get(scope)?.get(productSourceId);
  return byPort ? (byPort.get(portId) ?? null) : undefined;
}

/** Connector names a note about what they carry spells out before "and N more". */
const UNSURE_NAMES_SHOWN = 5;

/** What the report says of a part type's ports: the ones not brought in, with the reason, and the ones whose facing or kind had to be taken. Nothing when all came in as the file has them. */
function portNotes(ports: number, read: PortsRead): string[] {
  const out: string[] = [];
  const missing = [...read.left.values()].reduce((sum, n) => sum + n, 0);
  if (missing > 0) {
    const one = missing === 1;
    const which = missing < ports ? `${missing} of its ${ports} connection points ${one ? "wasn't" : "weren't"}` : one ? "its connection point wasn't" : `its ${ports} connection points weren't`;
    const why = read.left.size === 1 ? [...read.left.keys()].join("") : [...read.left].map(([reason, n]) => `${n}: ${reason}`).join("; ");
    out.push(`${which} brought in (${why}); add ${one ? "it" : "them"} to the type by hand`);
  }
  const { length: brought } = read.connectors;
  if (read.facedBySide > 0) {
    const one = read.facedBySide === 1;
    const which = read.facedBySide < brought ? `${read.facedBySide} of its connection points ${one ? "faces" : "face"}` : one ? "its connection point faces" : "its connection points face";
    out.push(`the file doesn't say which way ${which}, so ${one ? "it was" : "they were"} brought in facing out of the nearest side of its box; check ${one ? "it" : "them"} before you route from ${one ? "it" : "them"}`);
  }
  out.push(...read.unsure);
  return out;
}

/** A short, stable id part from a text (FNV-1a, base 36): the same box gives the same id on every import. */
function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** What the file gives a part type to hold: its type parameters with their values, and the instance parameters its parts have values for. */
interface TypeParameters {
  readonly typeParams: readonly ParamDef[];
  readonly typeValues: Readonly<Record<string, ParamValue>>;
  readonly instanceParams: readonly ParamDef[];
  /** What the report says of the values that weren't brought in, or null when all were. */
  readonly note: string | null;
  /** A short text that differs when the parameters or type values do; empty when the file gives none. */
  readonly key: string;
}

/** Per plan (keyed on the plan's `joinedTo` closure, as the port maps are): the values the file names no parameter for, and how many types they are on. */
const unnamedValueCounts = new WeakMap<object, { values: number; types: number }>();

/** Boxes made in the current plan of products no class takes, by what the file says they are. */
const unclassedBoxCounts = new WeakMap<object, Map<string, number>>();

function countUnclassedBox(scope: object, kind: string): void {
  const counted = unclassedBoxCounts.get(scope) ?? new Map<string, number>();
  counted.set(kind, (counted.get(kind) ?? 0) + 1);
  unclassedBoxCounts.set(scope, counted);
}

export function importedUnclassedBoxes(scope: object): ReadonlyMap<string, number> {
  return unclassedBoxCounts.get(scope) ?? new Map();
}

/** What `kernel.part` counted in the current plan of values the file names no parameter for, for the plan's one note about them. */
export function importedUnnamedValues(scope: object): { readonly values: number; readonly types: number } {
  return unnamedValueCounts.get(scope) ?? { values: 0, types: 0 };
}

/** Read once for the products that share a type (the plan hands every one of them the same list), per category and type name. */
const typeParameterReads = new WeakMap<readonly ImportProduct[], Map<string, TypeParameters>>();

function typeParameters(ctx: ImportRuleContext, p: ImportProduct, category: PartCategory, typeName: string): TypeParameters {
  const siblings = ctx.sameType(p);
  let reads = typeParameterReads.get(siblings);
  if (!reads) typeParameterReads.set(siblings, (reads = new Map<string, TypeParameters>()));
  const readKey = `${category}\n${typeName}`;
  const had = reads.get(readKey);
  if (had) return had;
  const library = libraryParameters(category, typeName);
  const left = { noUnit: 0, unnamed: 0, misfit: 0 };
  const type = readParameters(p.typeValues, library, new Set(), left);
  const instanceParams = instanceParameters(siblings, library, new Set(type.params.map((q) => q.name)), left);
  if (left.unnamed > 0) {
    const counted = unnamedValueCounts.get(ctx.joinedTo) ?? { values: 0, types: 0 };
    unnamedValueCounts.set(ctx.joinedTo, { values: counted.values + left.unnamed, types: counted.types + 1 });
  }
  const any = type.params.length > 0 || instanceParams.length > 0;
  const read: TypeParameters = { typeParams: type.params, typeValues: type.values, instanceParams, note: valuesLeftNote(left), key: any ? shortHash(JSON.stringify([type.params, type.values, instanceParams])) : "" };
  reads.set(readKey, read);
  return read;
}

/**
 * A placed part at the product's own insertion point and turn, as the box of
 * its shape, of a part type made once per type in the file. The file's ports
 * on it are the type's connectors; the report says which ports weren't
 * brought in. The values the file names a parameter for come in as the
 * type's parameters and values and the part's own; the report counts the
 * ones that didn't. The rule joins it to nothing: the plan links its
 * connectors to the runs and fittings the file joins them to (`joins.ts`).
 */
const part: ImportRuleDef = {
  id: "kernel.part",
  label: "Parts as boxes of their type",
  forKinds: ["part"],
  convert(p, ctx) {
    const level = needLevel(ctx, p);
    if (typeof level === "string") return fail(level);
    const category = ctx.cls.recognize?.partCategories?.[0] ?? ctx.options.category;
    if (!isPartCategory(category)) return fail(`${ctx.cls.label} doesn't say which part category it is`);
    const b = readableBounds(p);
    if (!b) return fail(p.geometry.unread ? `its shape is ${p.geometry.unread}` : SIZE_UNREAD);
    const unclassed = ctx.options[UNCLASSED_OPTION] === true;
    // A box of no class is re-seated at its own middle, so it keeps the file's turn wherever its insertion point is.
    const mode = unclassed ? "unclassed" : category === "generic" ? "generic" : "approximate";
    const exact = mode !== "approximate";
    const placed = partSeat(p, b, mode);
    let seat = unclassed ? boxSeat(placed) : placed;
    // The box is what products of one file type are matched on, so it is rounded steadily: the same box must give the same numbers at any turn.
    const length = exact ? (n: number) => Math.round(n * 1e6) / 1e6 : steady;
    const sizeOf = (s: PartSeat) => ({ x: length(s.box.max.x - s.box.min.x), y: length(s.box.max.y - s.box.min.y), z: length(s.box.max.z - s.box.min.z) });
    let size = sizeOf(seat);
    if (size.x < 1 || size.y < 1 || size.z < 1) return fail("it has no size");
    // Its solid when it isn't the box `size` gives (an upright prism or cylinder), from the part's own point.
    let solid: PartPrimitive | null = null;
    // Or its several solids, when the file draws it as separate pieces (`ImportGeometry.pieces`).
    let solids: PartPrimitive[] | null = null;
    // Or, when no exact simple solid fits, its free-form mesh kept as a mesh file (`ImportGeometry.mesh`).
    let mesh: MeshSeat["file"] | null = null;
    let mount: "on_side" | undefined;
    if (exact && p.geometry.pieces) {
      if (p.openings || p.features?.length) return fail(unclassed ? BOX_UNSURE : "it has separate openings or projections a generic model cannot keep");
      const many = piecesSeat(p);
      if (typeof many === "string") return fail(many);
      if (many.size.x < 1 || many.size.y < 1 || many.size.z < 1) return fail("it has no size");
      ({ seat, size, solids } = many);
    } else if (exact) {
      const centred = unclassed ? seat : boxSeat(seat);
      if (p.openings || p.features?.length) return fail(unclassed ? BOX_UNSURE : "it has separate openings or projections a generic model cannot keep");
      if ((unclassed && !seat.own) || !matchesPartBox(p.geometry, centred.origin, centred.rotationDeg, size)) {
        // The file's placement can't seat it (tilted, upside down, the box turned inside it): the box's own turn, read from its shape.
        const own = evidenceSeat(p);
        if (own === "tilted") return fail(TILTED_BOX);
        const ownSize = own && sizeOf(own);
        if (own && ownSize && ownSize.x >= 1 && ownSize.y >= 1 && ownSize.z >= 1 && matchesPartBox(p.geometry, own.origin, own.rotationDeg, ownSize)) {
          seat = own;
          size = ownSize;
        } else {
          // Not a box: an upright or level prism or an upright cylinder, every face checked, is stored as itself.
          const prism = prismSeat(p);
          if (typeof prism === "string" || !prism || prism.size.x < 1 || prism.size.y < 1 || prism.size.z < 1) {
            // Failing those, a free-form mesh is kept exactly, as a mesh file, before the product stays linked.
            const meshed = meshSeat(p, ctx);
            if (typeof meshed === "string") return fail(meshed);
            if (!meshed) {
              if (typeof prism === "string") return fail(prism);
              return fail(unclassed ? BOX_UNSURE : p.geometry.unread ? `its shape is ${p.geometry.unread}, and a generic model here can only be a box, upright prism or cylinder` : NOT_A_BOX);
            }
            ({ seat, size, solid, file: mesh } = meshed);
          } else ({ seat, size, solid, mount } = prism);
        }
      }
    }
    if (unclassed && (!p.partExportClass || ctx.cls.source !== "builtin" || category !== "generic")) {
      return fail("a generic model cannot preserve its classification on export");
    }
    const centre = unclassed ? { x: 0, y: 0, z: size.z / 2 } : { x: length((seat.box.min.x + seat.box.max.x) / 2), y: length((seat.box.min.y + seat.box.max.y) / 2), z: length((seat.box.min.z + seat.box.max.z) / 2) };
    const typeName = typeNameOf(p, nameOf(p));
    // No class is homed on it: it keeps what the file says it is on its type, and its material where this model has it.
    const said = p.predefinedType && !/^(NOTDEFINED|USERDEFINED)?$/i.test(p.predefinedType) ? p.predefinedType.toUpperCase().slice(0, 80) : null;
    const kept = unclassed && p.partExportClass ? { entity: p.entity, exportClass: p.partExportClass, ...(said ? { predefinedType: said } : {}) } : null;
    const ports = partConnectors(ctx, p, seat);
    const { connectors } = ports;
    // A part type's box and connectors hang off its own point, so products share one only while theirs sit the same way from theirs.
    const geometry: PartPrimitive[] = solids ?? [solid ?? { kind: "box", center: [centre.x, centre.y, centre.z], size: [size.x, size.y, size.z] }];
    const boxKey = `${size.x}x${size.y}x${size.z}@${centre.x},${centre.y},${centre.z}${mesh ? `~mesh:${mesh.info.digest}` : ""}${solids ? `~${solids.map(shapeKey).join("~")}` : solid ? `~${shapeKey(solid)}` : ""}${connectors.length > 0 ? `#${connectorsKey(connectors)}` : ""}${kept ? `!${kept.entity}:${kept.exportClass.occurrence ?? ""}:${kept.exportClass.type}` : ""}`;
    const parameters = typeParameters(ctx, p, category, typeName);
    const typeOf = (source: string, suffix: string) => (): PartTypeElement => {
      const definition: PartTypeDefinition = {
        // A type name may give only a rating. Preserve the family for class recognition.
        familyName: p.typeFamily?.trim().slice(0, 200) || typeName,
        typeName,
        category,
        typeParams: [...parameters.typeParams],
        typeValues: { ...parameters.typeValues },
        instanceParams: [...parameters.instanceParams],
        connectors,
        geometry,
        // A mesh is drawn as itself in plans (`planDisplay: "model"`): its box is for picking and clash only.
        symbol: mesh ? [] : geometry.map(primitivePlanSymbol),
        tagFields: ["mark"],
        source: { kind: "ifc", ...(kept ?? { entity: p.entity }), typeName, boundingBoxGeometry: true },
        ...(mesh ? { model: meshFilePartModel(mesh.info), description: MESH_PART_DESCRIPTION } : {}),
      };
      return { id: ctx.idFor(source, suffix), kind: "part_type", version: 0, authoredRev: {}, definition };
    };
    // Its mesh file, before the type that names it: one record and one file however many products and types name it.
    if (mesh) {
      const why = ctx.meshFile ? ctx.meshFile(mesh) : "this import has nowhere to keep a mesh file";
      if (why !== null) return fail(why);
      if (mesh.turned > 0) ctx.note(`${typeName}: ${mesh.turned} of its mesh's triangles faced inwards in the file and were turned to face out`);
    }
    let type: PartTypeElement | string;
    if (p.typeId) {
      // The first met of a file type keeps the type's plain id; a product of that type whose box or connectors sit differently gets a variant of its own.
      type = ctx.shared<PartTypeElement>(`part_type:${p.typeId}`, typeOf(p.typeId, "type"));
      if (typeof type !== "string") {
        // A file type can leave PredefinedType to its occurrences. Equal boxes can still be different kinds.
        const source = type.definition.source;
        const differentKind = kept && (source.kind !== "ifc" || source.entity !== kept.entity
          || source.exportClass?.occurrence !== kept.exportClass.occurrence || source.exportClass.type !== kept.exportClass.type);
        if (differentKind || !hasShape(type, geometry, connectors, mesh?.info.digest)) type = ctx.shared<PartTypeElement>(`part_type:${p.typeId}:${boxKey}`, typeOf(p.typeId, `type-${shortHash(boxKey)}`));
      }
    } else type = ctx.shared<PartTypeElement>(`part_type:${category}:${typeName}:${boxKey}${parameters.key ? `:${parameters.key}` : ""}`, typeOf(p.sourceId, "type"));
    if (typeof type === "string") return fail(type);
    if (kept) countUnclassedBox(ctx.joinedTo, said ? `${kept.entity} ${said}` : kept.entity);
    else if (seat.why) ctx.note(`${typeName}: ${seat.why}`);
    for (const note of portNotes(p.ports.length, ports)) ctx.note(`${typeName}: ${note}`);
    if (parameters.note) ctx.note(`${typeName}: ${parameters.note}`);
    rememberPartPorts(ctx.joinedTo, p.sourceId, ports.byPort);
    const record: PartInstance = {
      ...base(ctx, p, level),
      kind: "part",
      typeId: type.id,
      levelId: level.id,
      position: exact ? { x: seat.origin.x, y: seat.origin.y } : roundPlan(seat.origin),
      offsetMm: exact ? seat.origin.z - level.elevationMm : round(seat.origin.z - level.elevationMm),
      rotationDeg: seat.rotationDeg,
      ...(mount ? { mount } : {}),
      mark: importedMark(ctx, p),
      values: { ...ctx.values(p), ...instanceValues(p, type.definition.instanceParams), ...(unclassed ? materialValue(p) : {}) },
    };
    return { ok: true, records: [record] };
  },
};

/** What a part type whose shape is a mesh file says of itself (its description, shown with its properties). */
export const MESH_PART_DESCRIPTION = "Shape: a mesh kept exactly from its IFC file. It can be moved, copied, deleted and scheduled; its shape can't be edited.";

/** A part's seat, box and mesh file, for a product whose shape is a free-form mesh (`ImportGeometry.mesh`). */
interface MeshSeat {
  readonly seat: PartSeat;
  readonly size: ImportPoint;
  /** Its box, as the type's feature box (picking, clash). */
  readonly solid: PartPrimitive;
  readonly file: { readonly info: MeshFileInfo; readonly bytes: Uint8Array; readonly turned: number };
}

/**
 * A product's free-form mesh as a mesh file, seated at the file's own placement: turned about the vertical as it is,
 * the triangles in its own frame as the file gives them (so copies of one type share one file). A product tilted in
 * the file keeps its tilt in its triangles, turned 0. Null: it has no mesh. A string: why it stays linked.
 */
function meshSeat(p: ImportProduct, ctx: ImportRuleContext): MeshSeat | string | null {
  const read = p.geometry.mesh;
  if (!read) return null;
  // An import with nowhere to keep a mesh file doesn't try: the product stays linked as a mesh no simple solid fits.
  if (!ctx.meshFile) return null;
  if ("unread" in read) return `its shape is a mesh, and ${read.unread}`;
  const own = p.placement;
  if (!own) return null;
  // Upright to within 1.4 µm a metre: a mesh is exact, so a lean the box rules let pass is kept in its triangles.
  const upright = own.zAxis.z >= MESH_UPRIGHT_COS;
  const { xAxis: x, zAxis: z } = own;
  const y = { x: z.y * x.z - z.z * x.y, y: z.z * x.x - z.x * x.z, z: z.x * x.y - z.y * x.x };
  const tris = read.triangles;
  const positions = upright ? tris : tris.map((_, i) => {
    const k = i - (i % 3);
    const [u, v, w] = [tris[k] as number, tris[k + 1] as number, tris[k + 2] as number];
    const axis = (["x", "y", "z"] as const)[i % 3]!;
    return u * x[axis] + v * y[axis] + w * z[axis];
  });
  const indices = Array.from({ length: positions.length / 3 }, (_, i) => i);
  const checked = checkMesh(positions, indices);
  if (typeof checked === "string") return checked === MESH_SEVERAL_PIECES ? `its shape is ${checked}` : `its shape is a mesh that isn't one closed solid: ${checked}`;
  const { bytes, info } = meshFileOf(checked);
  const [x0, y0, z0] = info.bounds.min;
  const [x1, y1, z1] = info.bounds.max;
  const size = { x: x1 - x0, y: y1 - y0, z: z1 - z0 };
  if (size.x < 1 || size.y < 1 || size.z < 1) return "it has no size";
  const angle = upright ? (Math.atan2(x.y, x.x) * 180) / Math.PI : 0;
  const seat: PartSeat = {
    origin: own.origin,
    rotationDeg: ((angle % 360) + 360) % 360,
    box: { min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } },
    own: true,
    why: upright ? null : "it is tilted in the file; its mesh keeps the tilt",
    axes: upright ? { x, y, z } : HOST_AXES,
  };
  const solid: PartPrimitive = { kind: "box", center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], size: [size.x, size.y, size.z] };
  return { seat, size, solid, file: { info, bytes, turned: checked.turned } };
}

const SIZE_UNREAD = "its size couldn't be read";
const NOT_A_BOX = "its shape isn't a box, upright prism or cylinder the importer can verify, so it could come in too big";
/** A component (furniture, casework) can only be a box. */
const COMPONENT_NOT_A_BOX = "its shape isn't a rectangular solid the importer can verify, so it could come in too big";

/** The volume an extrusion sweeps, mm³: its section's area (less any holes) along its direction. */
function extrusionVolume(x: ImportExtrusion): number {
  const area = (loop: readonly ImportPoint[]) => {
    let ax = 0, ay = 0, az = 0;
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i] as ImportPoint, b = loop[(i + 1) % loop.length] as ImportPoint;
      ax += a.y * b.z - a.z * b.y;
      ay += a.z * b.x - a.x * b.z;
      az += a.x * b.y - a.y * b.x;
    }
    return Math.abs(ax * x.along.x + ay * x.along.y + az * x.along.z) / 2;
  };
  return Math.max(0, area(x.base) - (x.holes ?? []).reduce((sum, hole) => sum + area(hole), 0));
}
const BOX_UNSURE = "the importer could not verify a matching box, upright prism or cylinder";
const TILTED_BOX = "it is a box tilted out of level, and a generic model here only turns about the vertical";

/** A product's box, when it is one: every corner a finite number. A box of NaN or infinite numbers is no size at all. */
function readableBounds(p: ImportProduct): { readonly min: ImportPoint; readonly max: ImportPoint } | null {
  const b = p.geometry.bounds;
  if (!b) return null;
  return [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z].every(Number.isFinite) ? b : null;
}

/** A product's material as a record's value, where this model has the material the file names. */
function materialValue(p: ImportProduct): Record<string, ParamValue> {
  const materialId = p.materialId ?? materialOf(p.material)?.id;
  return materialId ? { [MATERIAL_ID_KEY]: materialId } : {};
}

/** A component from the product's plan box; the class says which category. */
const component: ImportRuleDef = {
  id: "kernel.component",
  label: "Components as plan boxes",
  forKinds: ["component"],
  convert(p, ctx) {
    const level = needLevel(ctx, p);
    if (typeof level === "string") return fail(level);
    const category = ctx.fields.category ?? standingCategoryNamed(p, ctx.options.category) ?? ctx.options.category;
    if (typeof category !== "string") return fail(`${ctx.cls.label} doesn't say which kind of component it is`);
    const b = readableBounds(p);
    if (!b) return fail(SIZE_UNREAD);
    if (category === "footing") return footingRecord(p, ctx, level, b);
    // A standing component exports as a solid. The complete body must match that box,
    // including any turn inside the product's own frame. A plan envelope is insufficient.
    // An add-on can store a proven upright solid through its own height and
    // shape parameters. Geometry remains authoritative without vendor properties.
    const { heightField, shapeField, boxValue, cylinderValue } = ctx.options;
    const parameterized = typeof heightField === "string";
    const standing = keepsOwnHeight(category) || parameterized;
    const cylinderAllowed = parameterized && typeof shapeField === "string" && typeof cylinderValue === "string";
    const prism = cylinderAllowed ? prismFromEvidence(p.geometry, fileTurnDeg(p)) : null;
    const cylinder = prism && typeof prism !== "string" && !prism.lying && prism.shape.kind === "cylinder"
      ? { origin: prism.origin, rotationDeg: prism.rotationDeg, size: { x: 2 * prism.shape.radius, y: 2 * prism.shape.radius, z: prism.height } }
      : null;
    const box = cylinder ?? (standing ? productBox(p) : null);
    if (box === "tilted") return fail("the component is tilted out of level and can only turn about the vertical here");
    if (standing && (!box || p.openings || p.features?.length || (!cylinder && !matchesPartBox(p.geometry, box.origin, box.rotationDeg, box.size)))) {
      return fail(cylinderAllowed ? "the complete body must be one upright rectangular block or circular cylinder without cuts" : COMPONENT_NOT_A_BOX);
    }
    const height = box ? steady(box.size.z) : null;
    if (height !== null && height > COMPONENT_HEIGHT_MAX_MM) return fail(`it is taller than a component may be (over ${lengthText(COMPONENT_HEIGHT_MAX_MM, "metric")})`);
    const position = roundPlan(box?.origin ?? { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 });
    const turn = box ? { size: { x: steady(box.size.x), y: steady(box.size.y) }, rotationDeg: box.rotationDeg } : uprightTurn(p);
    const size = turn?.size ?? { x: round(b.max.x - b.min.x), y: round(b.max.y - b.min.y) };
    if (height !== null && !(height > 0 && size.x > 0 && size.y > 0)) return fail("a component dimension rounds to zero");
    const z = box ? box.origin.z : turn ? p.placement?.origin.z : undefined;
    const member = memberBase(ctx, p, level);
    const shape = cylinder ? cylinderValue : boxValue;
    const record: Component = {
      ...member,
      kind: "component",
      category,
      typeName: typeNameOf(p, nameOf(p)),
      position,
      size,
      rotationDeg: turn?.rotationDeg ?? 0,
      ...(parameterized && height !== null ? {
        values: { ...member.values, [heightField]: height, ...(typeof shapeField === "string" && typeof shape === "string" ? { [shapeField]: shape } : {}) },
      } : height !== null ? { height } : {}),
      ...(z !== undefined ? { placement: { kind: "point" as const, levelId: level.id, position, offsetMm: round(z - level.elevationMm), rotationDeg: turn?.rotationDeg ?? 0 } } : {}),
    };
    return { ok: true, records: [record] };
  },
};

/**
 * A footing as the level block its shape proves to be (`footing-block.ts`), placed at its top; its depth goes to the
 * field its class names (`depthField`), where its body, quantity and export read it.
 */
function footingRecord(p: ImportProduct, ctx: ImportRuleContext, level: Level, b: { readonly min: ImportPoint; readonly max: ImportPoint }): ImportRuleResult {
  const upright = (q: ImportProduct) => (q.placement && q.placement.zAxis.z >= UPRIGHT_COS ? (Math.atan2(q.placement.xAxis.y, q.placement.xAxis.x) * 180) / Math.PI : null);
  // A footing that states its own polygon outline and whose body is exactly that outline: native and editable. One that
  // states none is judged as a block below, however its shape looks; a statement the body doesn't match is refused.
  const outlineOption = ctx.options[OUTLINE_PROPERTY_OPTION];
  if (typeof outlineOption === "string" && outlineOption.includes(".")) {
    const dot = outlineOption.indexOf(".");
    const stated = p.properties?.[outlineOption.slice(0, dot)]?.[outlineOption.slice(dot + 1)];
    if (stated !== undefined && stated !== null && stated !== "") {
      const drawn = statedOutlineBlock(p, stated, upright);
      if ("reason" in drawn) return fail(drawn.reason);
      const { origin: o, outline, depthMm, bottomZ, rotationDeg: turned } = drawn.block;
      const xs = outline.map((c) => c.x);
      const ys = outline.map((c) => c.y);
      const position = roundPlan(o);
      const rotation = Math.round(turned * 1000) / 1000;
      const field = ctx.options[DEPTH_FIELD_OPTION];
      const record = memberBase(ctx, p, level);
      const polygonal: Component = {
        ...record,
        ...(typeof field === "string" ? { values: { ...record.values, [field]: steady(depthMm) } } : {}),
        kind: "component",
        category: "footing",
        typeName: typeNameOf(p, nameOf(p)),
        position,
        // A footing with an outline keeps its outline's bounding box as its size, as the one that wrote it does.
        size: { x: steady(Math.max(...xs) - Math.min(...xs)), y: steady(Math.max(...ys) - Math.min(...ys)) },
        rotationDeg: rotation,
        placement: { kind: "point", levelId: level.id, position, offsetMm: pointOffset(bottomZ + depthMm, level), rotationDeg: rotation },
      };
      return { ok: true, records: [polygonal] };
    }
  }
  const found = footingBlock(p, b.max.z - b.min.z, (q) => (q.placement && q.placement.zAxis.z >= UPRIGHT_COS ? (Math.atan2(q.placement.xAxis.y, q.placement.xAxis.x) * 180) / Math.PI : null));
  if ("reason" in found) return fail(found.reason);
  const { origin, size } = found.block;
  const position = roundPlan(origin);
  const deg = Math.round(found.block.rotationDeg * 1000) / 1000;
  const rotationDeg = ((deg % 360) + 360) % 360;
  const depthField = ctx.options[DEPTH_FIELD_OPTION];
  const record = memberBase(ctx, p, level);
  const component: Component = {
    ...record,
    ...(typeof depthField === "string" ? { values: { ...record.values, [depthField]: steady(size.z) } } : {}),
    kind: "component",
    category: "footing",
    typeName: typeNameOf(p, nameOf(p)),
    position,
    size: { x: steady(size.x), y: steady(size.y) },
    rotationDeg,
    placement: { kind: "point", levelId: level.id, position, offsetMm: pointOffset(origin.z + size.z, level), rotationDeg },
  };
  return { ok: true, records: [component] };
}

/**
 * Furniture or casework the file names as a user-defined kind (IFC export writes casework as user-defined furniture
 * named "casework"), where the class would take it as the other one.
 */
function standingCategoryNamed(p: ImportProduct, classCategory: unknown): string | undefined {
  if (typeof classCategory !== "string" || !keepsOwnHeight(classCategory) || p.predefinedType?.toUpperCase() !== "USERDEFINED") return undefined;
  const named = p.objectType?.trim().toLowerCase();
  return named && keepsOwnHeight(named) ? named : undefined;
}

export const KERNEL_IMPORT_RULES: readonly ImportRuleDef[] = [wall, slab, ceiling, room, column, beam, opening, runSegment, runFitting, part, component, ...KERNEL_LINK_IMPORT_RULES];

/** An element id for imported records: `imp.<source>.<GlobalId>[.<suffix>]`, GlobalId's `$` as `-` (outside its alphabet, so ids stay distinct). */
export function importElementId(sourceKey: string, sourceId: string, suffix?: string): ElementId {
  return asElementId(`imp.${sourceKey}.${sourceId.replace(/\$/g, "-")}${suffix ? `.${suffix}` : ""}`);
}
