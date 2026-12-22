import { containsPoint, toLocal } from "./footing-outline";
import { activePackSet, elementPlacementOf, serviceNetworkTotals, type NetworkAdapter, type NetworkAdapterItem, type NetworkAggregation, type NetworkQuantities } from "@permitzip/bim-pack/runtime";
import { derivedZoneRule, derivedZonesOfHost } from "@permitzip/bim-kernel/spaces";
import { len3, lengthText, unitSystemOf, type UnitSystem } from "@permitzip/bim-kernel";
import type { ModelState, Vec2 } from "@permitzip/bim-kernel/types";
import { fromCanonical, to, type Quantity } from "@permitzip/bim-units";
import { GRAVITY_LOAD_SERVICE_ID, LOAD_KEYS, LOAD_PATH_ADAPTER_ID } from "./catalog";
import { frameOf, frameSupportsOf, type Frame, type FrameBeam, type FrameColumn, type FrameDeck, type FrameFooting, type FrameSupportColumn, type FrameSupports } from "./frame";
import { liveLoadRate } from "./live-loads";
import { sectionKey } from "./sections-precast";
import type { StatedWideFlangeSection } from "./sections-stated";
import { simpleBeam, simpleBeamWithShear, SimpleBeamInputError, type PointLoad } from "./simple-beam";
import { carriesDeck, deckPointShares } from "./tributary";
import { TRIBUTARY_RULE_ID } from "./tributary-zone";

/** Shared by field invalidation and the script guard against incomplete frames. */
export const LOAD_PATH_READ_KINDS = ["level", "beam", "column", "slab", "component", "part", "part_type", "element_type"] as const;

/**
 * The gravity load path (KERNEL-FOUNDATION §3.5): a `struct.gravity_load`
 * network whose nodes are members and supports. Each beam is a simple span:
 * its uniform load (self-weight and live load over its tributary strip) and
 * its point loads (equipment and incoming secondary-beam reactions) give two
 * end reactions. An end bears on a column or explicitly named girder; each
 * column bears on a footing or the column below. The pack contributes that
 * network (`LOAD_PATH_ADAPTER`)
 * and the kernel totals it downward (`serviceNetworkTotals`: `networkTotals`
 * over `accumulateBelow`, each load-case key summed), the same core electrical
 * demand totals through.
 *
 * One service-level case: dead (member self-weight), live (by use, ASCE 7-22
 * Table 4.3-1, unreduced) and equipment (operating weights; ASCE 7 counts
 * fixed equipment as dead load, kept apart here so it can be traced). No load
 * factors or combinations: those are scenarios (round 6). Footing and deck
 * self-weight are not counted.
 */

export const LOAD_CASES = ["dead", "live", "equipment"] as const;
export type LoadCase = (typeof LOAD_CASES)[number];

/** Newtons by case, inside the walk. */
type Vector = Readonly<Record<LoadCase, number>>;

const ZERO: Vector = { dead: 0, live: 0, equipment: 0 };

const addVectors = (a: Vector, b: Vector): Vector => ({ dead: a.dead + b.dead, live: a.live + b.live, equipment: a.equipment + b.equipment });

export interface CaseLoads {
  readonly dead: Quantity<"force">;
  readonly live: Quantity<"force">;
  readonly equipment: Quantity<"force">;
  /** The service-level total: dead + live + equipment, unfactored. */
  readonly total: Quantity<"force">;
}

function loads(v: Vector): CaseLoads {
  return {
    dead: fromCanonical("force", v.dead),
    live: fromCanonical("force", v.live),
    equipment: fromCanonical("force", v.equipment),
    total: fromCanonical("force", v.dead + v.live + v.equipment),
  };
}

export interface BeamLoadResult {
  readonly id: string;
  readonly label: string;
  readonly span: Quantity<"length">;
  readonly uniformDead: Quantity<"line_load">;
  readonly uniformLive: Quantity<"line_load">;
  /** Applied point actions, including the end, case and station of incoming beam reactions. */
  readonly pointLoads: readonly {
    readonly from: string;
    readonly load: Quantity<"force">;
    readonly at: Quantity<"length">;
    readonly loadCase: LoadCase;
    readonly sourceMemberId?: string;
    readonly sourceEnd?: "start" | "end";
  }[];
  readonly startSupport: MemberSupport | null;
  readonly endSupport: MemberSupport | null;
  readonly startColumnId: string | null;
  readonly endColumnId: string | null;
  readonly startReaction: CaseLoads;
  readonly endReaction: CaseLoads;
  readonly maxMoment: Quantity<"moment">;
  readonly maxMomentAt: Quantity<"length">;
  /** Largest absolute internal shear from simple-span equilibrium. */
  readonly maxShear: Quantity<"force">;
  /** Largest elastic bending deflection (positive down), present only when both explicit `E` and catalog `Ix` are available. */
  readonly maxDeflection?: Quantity<"length">;
  /** Distance from beam start to `maxDeflection`; present with `maxDeflection`. */
  readonly maxDeflectionAt?: Quantity<"length">;
  /** Largest elastic bending deflection under the modeled live load only. */
  readonly maxLiveDeflection?: Quantity<"length">;
  /** Distance from beam start to `maxLiveDeflection`; present with `maxLiveDeflection`. */
  readonly maxLiveDeflectionAt?: Quantity<"length">;
}

export interface ColumnLoadResult {
  readonly id: string;
  readonly label: string;
  /** What it bears on: a footing, a pedestal on a footing, the column below, or nothing. */
  readonly bearsOn: Bearing;
  /** Everything it carries down, its own weight included. */
  readonly load: CaseLoads;
}

export interface FootingLoadResult {
  readonly id: string;
  readonly label: string;
  readonly columnIds: readonly string[];
  readonly load: CaseLoads;
}

/** An empty network sum gives zero even when no bearing was established.
 * Keep zero components of an actual reaction and withhold a missing reaction. */
export function hasFootingReaction(footing: FootingLoadResult): boolean {
  return footing.columnIds.length > 0;
}

export interface LoadPathResult {
  readonly beams: readonly BeamLoadResult[];
  readonly columns: readonly ColumnLoadResult[];
  /** Foundation reactions only. Intermediate pedestal forces are reported separately. */
  readonly footings: readonly FootingLoadResult[];
  readonly pedestals: readonly FootingLoadResult[];
  /** Beam ends that bear on no column, and their reactions (they reach no footing). */
  readonly unsupportedBeamEnds: readonly { readonly beamId: string; readonly end: "start" | "end"; readonly load: CaseLoads }[];
  /** What the walk could not count, in plain words. */
  readonly problems: readonly string[];
  readonly basis: string;
}

/**
 * Whether the load path's dead load is the whole service dead load. It is
 * not: only beam and column self-weight with catalogue or stated weights is counted,
 * never deck self-weight or superimposed dead (`LOAD_PATH_BASIS`). A check
 * that takes its dead load from here is preliminary, never a verified design.
 */
export const LOAD_PATH_DEAD_LOAD_COMPLETE: boolean = false;

/** What a preliminary check says about the load path's dead load. */
export const LOAD_PATH_DEAD_LOAD_GAP = "Dead load from the gravity load path is incomplete: it counts only beam and column self-weight and fixed equipment, not deck self-weight or superimposed dead.";

export const LOAD_PATH_BASIS = "One service-level case (dead + live + equipment, unfactored). Dead load includes self-weight only for beams and columns with catalogue sections or sections given with their own weight. Deck and footing self-weight are excluded. Pedestal self-weight is also excluded. Live load by use from ASCE 7-22 Table 4.3-1, unreduced. Only equipment with a modeled weight and a load path contributes. Load combinations are not applied. A licensed structural engineer must check the loads and supports before design use.";

/** A supported beam end and the exact receiving station when it frames into a girder. */
export type MemberSupport =
  | { readonly kind: "column"; readonly id: string }
  | {
      readonly kind: "girder";
      readonly id: string;
      /** Station used by the receiving girder analysis, clamped to its physical span. */
      readonly station: Quantity<"length">;
      /** Original projection when an endpoint within tolerance lies just beyond the girder span. */
      readonly projectedStation?: Quantity<"length">;
    };

/** A beam end this far beyond a column's half-size, in plan, still bears on it. */
export const BEARING_SLACK_MM = 50;
/** Heights this close are the same bearing elevation (a beam's depth below its top, a base plate). */
const BEARING_HEIGHT_MM = 600;

const sub = (a: Vec2, b: Vec2) => ({ x: a.x - b.x, y: a.y - b.y });
const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

/** Station along a beam (mm from its start) and distance off its line. */
function onBeam(beam: FrameBeam, p: Vec2): { readonly station: number; readonly off: number; readonly length: number } {
  const d = sub(beam.end, beam.start);
  const length = Math.hypot(d.x, d.y);
  const q = sub(p, beam.start);
  const station = length > 0 ? (q.x * d.x + q.y * d.y) / length : 0;
  const off = length > 0 ? Math.abs(q.x * d.y - q.y * d.x) / length : Math.hypot(q.x, q.y);
  return { station, off, length };
}

const FOOTING_SLACK_MM = 25;
function onFooting(f: FrameFooting, p: Vec2): boolean {
  // A stated polygon footprint: the point is in it (25 mm of slack, as the rectangle has).
  if (f.outline) return containsPoint(f.outline, toLocal(p, f.position, f.rotationDeg), FOOTING_SLACK_MM);
  if (f.pedestal?.round) return dist(p, f.position) <= f.size.x / 2 + FOOTING_SLACK_MM;
  const r = (-f.rotationDeg * Math.PI) / 180;
  const q = sub(p, f.position);
  const x = q.x * Math.cos(r) - q.y * Math.sin(r);
  const y = q.x * Math.sin(r) + q.y * Math.cos(r);
  return Math.abs(x) <= f.size.x / 2 + FOOTING_SLACK_MM && Math.abs(y) <= f.size.y / 2 + FOOTING_SLACK_MM;
}

/** Plan buckets so a bearing search reads the few nearby supports, not all of them. */
class Buckets<T extends { readonly position: Vec2 }> {
  private readonly cells = new Map<string, T[]>();
  constructor(
    items: readonly T[],
    private readonly cellMm: number,
  ) {
    for (const it of items) {
      const k = this.key(it.position.x, it.position.y);
      const list = this.cells.get(k);
      if (list) list.push(it);
      else this.cells.set(k, [it]);
    }
  }
  private key(x: number, y: number): string {
    return `${Math.floor(x / this.cellMm)},${Math.floor(y / this.cellMm)}`;
  }
  near(p: Vec2): T[] {
    const cx = Math.floor(p.x / this.cellMm);
    const cy = Math.floor(p.y / this.cellMm);
    const out: T[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) out.push(...(this.cells.get(`${cx + dx},${cy + dy}`) ?? []));
    return out;
  }
}

type FootingIndex = Pick<Buckets<FrameFooting>, "near"> & { readonly byId: ReadonlyMap<string, FrameFooting> };
const footingIndexes = new WeakMap<readonly FrameFooting[], FootingIndex>();

/**
 * A joined footing keeps its insertion point, which can be far from the bearing.
 * Group by reach so the nine-cell search covers every turned corner and one long
 * foundation does not enlarge the search for all the ordinary pads.
 */
function footingBuckets(footings: readonly FrameFooting[]): FootingIndex {
  const cached = footingIndexes.get(footings);
  if (cached) return cached;
  const groups = new Map<number, FrameFooting[]>();
  for (const f of footings) {
    const reach = f.outline
      ? f.outline.reduce((r, p) => Math.max(r, Math.hypot(p.x, p.y)), 0) + FOOTING_SLACK_MM
      : Math.hypot(f.size.x / 2 + FOOTING_SLACK_MM, f.size.y / 2 + FOOTING_SLACK_MM);
    const cell = reach <= 4000 ? 4000 : 4000 * 2 ** Math.ceil(Math.log2(reach / 4000));
    const group = groups.get(cell);
    if (group) group.push(f);
    else groups.set(cell, [f]);
  }
  const indexes = Array.from(groups, ([cell, items]) => new Buckets(items, cell));
  const [single] = indexes;
  const index: FootingIndex = {
    byId: new Map(footings.map(f => [f.id, f])),
    near: single && indexes.length === 1 ? p => single.near(p) : p => indexes.flatMap(group => group.near(p)),
  };
  footingIndexes.set(footings, index);
  return index;
}

/** The geometric bearing test is shared by the lint and the gravity analysis.
 * Only the analysis requires a unique receiving column to transfer a reaction. */
function columnBearingDistanceMm(c: FrameSupportColumn, beam: Pick<FrameBeam, "levelId">, at: Vec2, z: number): number | null {
  const reaches = c.topLevelId === beam.levelId || Math.abs(c.topZMm - z) <= BEARING_HEIGHT_MM || (c.baseZMm < z - 100 && z <= c.topZMm + BEARING_HEIGHT_MM);
  if (!reaches) return null;
  const distance = dist(c.position, at);
  return distance <= c.radiusMm + BEARING_SLACK_MM ? distance : null;
}

function bearingColumn<C extends FrameSupportColumn>(columns: Buckets<C>, beam: Pick<FrameBeam, "levelId">, at: Vec2, z: number): C | null {
  let best: C | null = null;
  let bestD = Infinity;
  for (const c of columns.near(at)) {
    const d = columnBearingDistanceMm(c, beam, at, z);
    if (d !== null && d < bestD) {
      best = c;
      bestD = d;
    }
  }
  return best;
}

export type Bearing = { readonly kind: "footing" | "pedestal" | "column"; readonly id: string } | null;

const supportBucketCache = new WeakMap<FrameSupports, Buckets<FrameSupportColumn>>();

/**
 * The closest geometric column candidate for checking the physical gap at
 * a beam end. When several columns qualify, gravity analysis flags the
 * ambiguity and withholds the transfer until the support is resolved.
 * Null for an end no column carries, or an element that is not a placed beam.
 */
export function beamEndColumn(model: Pick<ModelState, "elements">, beamId: string, end: "start" | "end"): FrameSupportColumn | null {
  const el = model.elements[beamId];
  if (el?.kind !== "beam") return null;
  const view = elementPlacementOf(model.elements, el);
  const p = view?.placement;
  const level = p ? model.elements[p.levelId] : undefined;
  if (!view?.levelKnown || p?.kind !== "line" || level?.kind !== "level") return null;
  const supports = frameSupportsOf(model);
  let buckets = supportBucketCache.get(supports);
  if (!buckets) {
    buckets = new Buckets(supports.columns, 2000);
    supportBucketCache.set(supports, buckets);
  }
  const at = end === "start" ? el.start : el.end;
  const z = level.elevationMm + (end === "start" ? p.startOffsetMm : p.endOffsetMm);
  return bearingColumn(buckets, { levelId: p.levelId }, at, z);
}

const columnBucketCache = new WeakMap<Frame, Buckets<FrameColumn>>();
const bearingCache = new WeakMap<object, ReadonlyMap<string, Bearing>>();

function columnBucketsOf(frame: Frame): Buckets<FrameColumn> {
  let b = columnBucketCache.get(frame);
  if (!b) {
    b = new Buckets(frame.columns, 2000);
    columnBucketCache.set(frame, b);
  }
  return b;
}

/**
 * What each column bears on: a footing under its base (in plan, top of
 * footing within a bearing height of the column's base), else a column whose
 * top meets its base, else nothing. Once per frame read.
 */
export function columnBearings(frame: Frame): ReadonlyMap<string, Bearing> {
  const hit = bearingCache.get(frame);
  if (hit) return hit;
  const out = bearingsOf(frame.columns, columnBucketsOf(frame), frame.footings);
  bearingCache.set(frame, out);
  return out;
}

/** `columnBearings` from the columns and footings alone (`frameSupportsOf`), once per supports read. */
export function supportBearings(supports: FrameSupports): ReadonlyMap<string, Bearing> {
  const hit = bearingCache.get(supports);
  if (hit) return hit;
  const out = bearingsOf(supports.columns, new Buckets(supports.columns, 2000), supports.footings);
  bearingCache.set(supports, out);
  return out;
}

/** Select the nearest bearing elevation. Equal matches are ambiguous, never resolved by element order. */
function bearingAt(near: readonly FrameFooting[], point: Vec2, z: number, matches?: FrameFooting[]): FrameFooting | undefined {
  let best: FrameFooting | undefined;
  let gap = Infinity;
  for (const candidate of near) {
    const distance = Math.abs(candidate.topZMm - z);
    if (distance > BEARING_HEIGHT_MM || distance > gap || !onFooting(candidate, point)) continue;
    if (matches) {
      if (distance < gap) matches.length = 0;
      matches.push(candidate);
    }
    best = distance < gap ? candidate : undefined;
    gap = distance;
  }
  return best;
}

/** Use the load path's elevation and footprint rules but keep ties for the designer to resolve.
 * The column key names a foundation, never the intermediate pedestal. */
export function foundationCandidates(footings: readonly FrameFooting[], column: FrameSupportColumn): readonly FrameFooting[] {
  const matches: FrameFooting[] = [];
  const index = footingBuckets(footings);
  const only = bearingAt(index.near(column.position), column.position, column.baseZMm, matches);
  if (!only?.pedestal) return matches;
  const pads: FrameFooting[] = [];
  bearingAt(index.near(only.position).filter(f => !f.pedestal), only.position, only.pedestal.baseZMm, pads);
  return pads;
}

/** A named pad is not interchangeable with a column or its intermediate pedestal. */
export function foundationPad(footings: readonly FrameFooting[], id: string): FrameFooting | undefined {
  const entry = footingBuckets(footings).byId.get(id);
  return entry?.pedestal ? undefined : entry;
}

const padCache = new WeakMap<readonly FrameFooting[], ReadonlyMap<string, string>>();
/** Pad under each pedestal, shared by the load path and the schedule. */
export function pedestalFootings(list: readonly FrameFooting[]): ReadonlyMap<string, string> {
  const cached = padCache.get(list);
  if (cached) return cached;
  const out = new Map<string, string>();
  if (list.some(f => f.pedestal)) {
    const pads = footingBuckets(list);
    for (const p of list) {
      if (!p.pedestal) continue;
      const pad = bearingAt(pads.near(p.position).filter(f => !f.pedestal), p.position, p.pedestal.baseZMm);
      if (pad) out.set(p.id, pad.id);
    }
  }
  padCache.set(list, out);
  return out;
}

function bearingsOf<C extends FrameSupportColumn>(list: readonly C[], columns: Buckets<C>, footingList: readonly FrameFooting[]): Map<string, Bearing> {
  const footings = footingBuckets(footingList);
  const pads = pedestalFootings(footingList);
  const out = new Map<string, Bearing>();
  for (const c of list) {
    const footing = bearingAt(footings.near(c.position), c.position, c.baseZMm);
    // A free-standing pier cannot establish a path to a foundation.
    if (footing?.pedestal) {
      out.set(c.id, pads.has(footing.id) ? { kind: "pedestal", id: footing.id } : null);
      continue;
    }
    const below = footing ? null : columns.near(c.position).find((o) => o !== c && Math.abs(o.topZMm - c.baseZMm) <= BEARING_HEIGHT_MM && dist(o.position, c.position) <= o.radiusMm + BEARING_SLACK_MM);
    out.set(c.id, footing ? { kind: "footing", id: footing.id } : below ? { kind: "column", id: below.id } : null);
  }
  return out;
}

function vectorOf(c: LoadCase, newtons: number): Vector {
  return { ...ZERO, [c]: newtons };
}

interface BeamWork {
  readonly beam: FrameBeam;
  readonly lengthM: number;
  readonly deadNPerM: number;
  liveNPerM: number;
  liveIncomplete: boolean;
  readonly points: BeamPoint[];
}

interface BeamPoint {
  readonly from: string;
  readonly newtons: number;
  readonly atM: number;
  readonly loadCase: LoadCase;
  readonly sourceMemberId?: string;
  readonly sourceEnd?: "start" | "end";
}

function readBeams(model: ModelState, frame: Frame, problems: string[], units: UnitSystem): Map<string, BeamWork> {
  const work = new Map<string, BeamWork>();
  for (const beam of frame.beams) {
    const lengthM = dist(beam.start, beam.end) / 1000;
    if (!(lengthM > 0)) {
      problems.push(`${beam.label} has no length, so it carries nothing`);
      continue;
    }
    if (!beam.section) problems.push(`${beam.label}'s section "${beam.sectionName}" isn't in the catalogue, so its own weight isn't counted`);
    work.set(beam.id, { beam, lengthM, deadNPerM: beam.section?.weight ?? 0, liveNPerM: 0, liveIncomplete: false, points: [] });
  }

  const tributaryOn = derivedZoneRule(TRIBUTARY_RULE_ID) !== null;
  if (!tributaryOn && frame.decks.length > 0) problems.push("Tributary areas aren't computed for this model (the Structural pack isn't in its pack set), so no live load reaches the beams");
  const decks = new Map<string, FrameDeck>(frame.decks.map((d) => [d.id, d]));
  for (const deck of frame.decks) {
    if (!deck.useId) problems.push(`${deck.label} has no use, so it carries no live load`);
    else if (!liveLoadRate(deck.useId)) problems.push(`${deck.label}'s use "${deck.useId}" has no live load in the Structural pack, so it carries none`);
  }
  if (tributaryOn) {
    for (const w of work.values()) {
      const el = model.elements[w.beam.id];
      if (!el) continue;
      for (const region of derivedZonesOfHost(model, el, TRIBUTARY_RULE_ID)) {
        const deck = decks.get(region.clearanceId);
        const rate = deck?.useId ? liveLoadRate(deck.useId) : null;
        if (!rate) {
          w.liveIncomplete = true;
          continue;
        }
        const [o0, o1, o2] = region.outline;
        if (!o0 || !o1 || !o2) continue;
        // The strip is width (across the beam) by length (along it); spread over the span.
        const widthM = dist(o0, o1) / 1000;
        const coveredM = dist(o1, o2) / 1000;
        w.liveNPerM += (rate.value * widthM * coveredM) / w.lengthM;
      }
    }
  } else if (frame.decks.length > 0) {
    for (const w of work.values()) {
      const levelDecks = frame.decksByLevel.get(w.beam.levelId) ?? [];
      if (levelDecks.some((d) => carriesDeck(d, w.beam))) w.liveIncomplete = true;
    }
  }

  const decksById = new Map<string, FrameDeck>(frame.decks.map((d) => [d.id, d]));
  for (const eq of frame.equipment) {
    const host = eq.host;
    if (host?.kind === "line") {
      const w = work.get(host.elementId);
      if (!w) {
        problems.push(`${eq.label} stands on ${host.elementId}, which isn't a beam the Structural pack reads, so its weight isn't in the load path`);
        continue;
      }
      const lengthMm = w.lengthM * 1000;
      if (host.stationMm > lengthMm + 1) problems.push(`${eq.label} stands ${lengthText(host.stationMm, units)} along ${w.beam.label}, past its end; it is taken at the end`);
      w.points.push({ from: eq.label, newtons: eq.weight, atM: Math.min(host.stationMm, lengthMm) / 1000, loadCase: "equipment" });
      continue;
    }
    const deck = host?.kind === "slab" ? decksById.get(host.elementId) : undefined;
    if (!deck) {
      problems.push(`${eq.label} stands on no beam or deck the Structural pack reads, so its weight isn't in the load path`);
      continue;
    }
    const { shares, cantilever } = deckPointShares(deck, frame.beamsByLevel.get(deck.levelId) ?? [], eq.position);
    if (shares.length === 0) problems.push(`${eq.label} stands on ${deck.label}, which no beam carries, so its weight isn't in the load path`);
    if (cantilever) problems.push(`${eq.label} stands on ${deck.label} past its last beam; that beam takes all of its weight`);
    for (const sh of shares) {
      const w = work.get(sh.supportId);
      if (!w) continue;
      const o = onBeam(w.beam, eq.position);
      w.points.push({ from: eq.label, newtons: eq.weight * sh.fraction, atM: Math.min(Math.max(o.station, 0), o.length) / 1000, loadCase: "equipment" });
    }
  }
  return work;
}

/** The load path of a model: every footing's, column's and beam's loads by case. */
interface BeamShare {
  readonly startSupport: MemberSupport | null;
  readonly endSupport: MemberSupport | null;
  readonly start: Vector;
  readonly end: Vector;
}

interface BeamSupportResolution {
  readonly support: MemberSupport | null;
  readonly reason: string | null;
}

/** Spatial index of beam centerlines, used only to explain endpoint crossings without explicit support evidence. */
class BeamBuckets {
  private readonly cells = new Map<string, FrameBeam[]>();
  constructor(beams: readonly FrameBeam[], private readonly cellMm: number) {
    for (const beam of beams) {
      const length = dist(beam.start, beam.end);
      const steps = Math.max(1, Math.ceil(length / (cellMm / 2)));
      const seen = new Set<string>();
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const x = beam.start.x + (beam.end.x - beam.start.x) * t;
        const y = beam.start.y + (beam.end.y - beam.start.y) * t;
        const key = this.key(x, y);
        if (seen.has(key)) continue;
        seen.add(key);
        const cell = this.cells.get(key);
        if (cell) cell.push(beam);
        else this.cells.set(key, [beam]);
      }
    }
  }
  private key(x: number, y: number): string {
    return `${Math.floor(x / this.cellMm)},${Math.floor(y / this.cellMm)}`;
  }
  near(p: Vec2): FrameBeam[] {
    const cx = Math.floor(p.x / this.cellMm);
    const cy = Math.floor(p.y / this.cellMm);
    const out = new Map<string, FrameBeam>();
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const beam of this.cells.get(`${cx + dx},${cy + dy}`) ?? []) out.set(beam.id, beam);
    return [...out.values()];
  }
}

function columnSupportCandidates(columns: Buckets<FrameColumn>, beam: FrameBeam, at: Vec2, z: number): FrameColumn[] {
  return columns.near(at).filter((c) => columnBearingDistanceMm(c, beam, at, z) !== null);
}

/** Keep gravity's plan station. Measure the single 3D gap to its actual
 * seat, including any distance beyond the girder's end after clamping. */
function girderSeat(target: FrameBeam, at: Vec2, z: number) {
  const projection = onBeam(target, at);
  const stationMm = Math.min(projection.length, Math.max(0, projection.station));
  const fraction = projection.length > 0 ? stationMm / projection.length : 0;
  const elevation = target.startZMm + (target.endZMm - target.startZMm) * fraction;
  const heightGap = Math.abs(z - elevation);
  const gap = len3({ x: projection.station - stationMm, y: projection.off, z: heightGap });
  return { stationMm, projectedMm: projection.station, gap, heightGap };
}

function beamSupportAt(
  beam: FrameBeam,
  end: "start" | "end",
  columns: Buckets<FrameColumn>,
  beamBuckets: BeamBuckets,
  beamsById: ReadonlyMap<string, FrameBeam>,
  toleranceMm: number,
): BeamSupportResolution {
  const at = end === "start" ? beam.start : beam.end;
  const z = end === "start" ? beam.startZMm : beam.endZMm;
  const directColumns = columnSupportCandidates(columns, beam, at, z);
  const invalid = end === "start" ? beam.invalidStartSupport : beam.invalidEndSupport;
  if (invalid) {
    return { support: null, reason: `${beam.label}'s ${end} support reference isn't a member id` };
  }
  const explicitId = end === "start" ? beam.startSupportId : beam.endSupportId;
  if (directColumns.length > 1) return { support: null, reason: `${beam.label}'s ${end} is within bearing range of multiple columns (${directColumns.map((c) => c.label).join(", ")})` };
  if (explicitId) {
    const target = beamsById.get(explicitId);
    if (!target) return { support: null, reason: `${beam.label}'s ${end} support ${explicitId} isn't a placed structural beam or girder` };
    if (target.id === beam.id) return { support: null, reason: `${beam.label} cannot support its own ${end}` };
    if (target.levelId !== beam.levelId) return { support: null, reason: `${beam.label}'s ${end} girder ${target.label} is on a different level` };
    const { stationMm, projectedMm, gap, heightGap } = girderSeat(target, at, z);
    if (heightGap > toleranceMm) return { support: null, reason: `${beam.label}'s ${end} and girder ${target.label} differ in elevation by more than the model connector tolerance` };
    if (!(gap <= toleranceMm)) {
      return { support: null, reason: `${beam.label}'s ${end} does not meet the named girder ${target.label} within the model connector tolerance` };
    }
    if (directColumns.length > 0) return { support: null, reason: `${beam.label}'s ${end} names girder ${target.label} and also reaches column ${directColumns[0]?.label}; the support is ambiguous` };
    const station = fromCanonical("length", stationMm / 1000);
    const projectedStation = stationMm === projectedMm ? undefined : fromCanonical("length", projectedMm / 1000);
    return {
      support: { kind: "girder", id: target.id, station, ...(projectedStation === undefined ? {} : { projectedStation }) },
      reason: null,
    };
  }
  const column = directColumns[0];
  if (directColumns.length === 1 && column) return { support: { kind: "column", id: column.id }, reason: null };
  const beamCrossings = beamBuckets.near(at)
    .filter((target) => target.id !== beam.id && target.levelId === beam.levelId)
    .filter((target) => girderSeat(target, at, z).gap <= toleranceMm);
  if (beamCrossings.length > 1) return { support: null, reason: `${beam.label}'s ${end} meets multiple beams (${beamCrossings.map((target) => target.label).join(", ")}) but has no explicit support reference` };
  const crossing = beamCrossings[0];
  if (crossing) return { support: null, reason: `${beam.label}'s ${end} meets ${crossing.label}, but a crossing alone is not support. Set struct.${end}_support to the girder id only if the connection is confirmed.` };
  return { support: null, reason: null };
}

function dependencyOrder(beams: readonly FrameBeam[], supports: ReadonlyMap<string, { readonly start: MemberSupport | null; readonly end: MemberSupport | null }>): { readonly order: readonly FrameBeam[]; readonly blocked: ReadonlySet<string> } {
  const byId = new Map(beams.map((b) => [b.id, b]));
  const pending = new Map(beams.map((b) => [b.id, 0]));
  const children = new Map<string, Set<string>>();
  for (const beam of beams) {
    const seen = new Set<string>();
    for (const support of [supports.get(beam.id)?.start, supports.get(beam.id)?.end]) {
      if (support?.kind !== "girder" || seen.has(support.id)) continue;
      seen.add(support.id);
      pending.set(support.id, (pending.get(support.id) ?? 0) + 1);
      const list = children.get(support.id) ?? new Set<string>();
      list.add(beam.id);
      children.set(support.id, list);
    }
  }
  const ready = beams.filter((b) => pending.get(b.id) === 0);
  const order: FrameBeam[] = [];
  // The array iterator also visits girders released by earlier reactions.
  for (const beam of ready) {
    order.push(beam);
    const released = new Set<string>();
    for (const support of [supports.get(beam.id)?.start, supports.get(beam.id)?.end]) {
      if (support?.kind !== "girder" || released.has(support.id)) continue;
      released.add(support.id);
      const next = (pending.get(support.id) ?? 0) - 1;
      pending.set(support.id, next);
      if (next === 0) {
        const parent = byId.get(support.id);
        if (parent) ready.push(parent);
      }
    }
  }
  const orderedIds = new Set(order.map((beam) => beam.id));
  const blocked = new Set(beams.filter((beam) => !orderedIds.has(beam.id)).map((beam) => beam.id));
  // Any beam that sends a reaction into a cyclic girder is also blocked from the footings.
  // Set iterators visit newly added members once, so even long chains into
  // a cycle take one visit per blocked member and connection.
  for (const parentId of blocked) {
    for (const childId of children.get(parentId) ?? []) blocked.add(childId);
  }
  return { order: order.filter((b) => !blocked.has(b.id)), blocked };
}

interface Built {
  readonly beams: readonly BeamLoadResult[];
  readonly network: NetworkAdapter<string, NetworkQuantities>;
  readonly bearsOn: ReadonlyMap<string, Bearing>;
  readonly unsupportedEnds: readonly { readonly beamId: string; readonly end: "start" | "end"; readonly load: Vector }[];
  readonly problems: readonly string[];
  /** The units the problems print lengths in. */
  readonly units: UnitSystem;
  /** Model connection tolerance used to resolve explicit beam/girder bearings. */
  readonly connectorToleranceMm: number;
}

const toQuantities = (v: Vector): NetworkQuantities => ({ [LOAD_KEYS.dead]: v.dead, [LOAD_KEYS.live]: v.live, [LOAD_KEYS.equipment]: v.equipment });
const fromQuantities = (q: NetworkQuantities | undefined): Vector => ({ dead: q?.[LOAD_KEYS.dead] ?? 0, live: q?.[LOAD_KEYS.live] ?? 0, equipment: q?.[LOAD_KEYS.equipment] ?? 0 });
const CASE_OF_KEY: ReadonlyMap<string, LoadCase> = new Map([
  [LOAD_KEYS.dead, "dead"],
  [LOAD_KEYS.live, "live"],
  [LOAD_KEYS.equipment, "equipment"],
]);

/** Compare member-provided properties once per frame. Different citations
 * alone do not change the section. Never merge values from two records. */
function warnOnConflictingSections(frame: Frame, problems: string[]): void {
  const names = new Map<string, { id: string; section: StatedWideFlangeSection }>();
  const warned = new Set<string>();
  const compare = ({ id, section }: FrameBeam | FrameColumn) => {
    if (!section || !("stated" in section)) return;
    const key = sectionKey(section.id);
    const previous = names.get(key);
    if (!previous) {
      names.set(key, { id, section });
      return;
    }
    if (previous.section === section || warned.has(key)) return;
    const fields = ["depth", "flangeWidth", "webThickness", "flangeThickness", "weight", "area", "ix", "sx"] as const;
    if (fields.some((field) => section[field] !== previous.section[field])) {
      warned.add(key);
      problems.push(`Section "${section.id}" has different properties on ${previous.id} and ${id}. Each member uses its own values. Check both sources or give these sections distinct names.`);
    }
  };
  frame.beams.forEach(compare);
  frame.columns.forEach(compare);
}

/**
 * The load path's network, every node an element: footings are roots,
 * columns their children (and a column on a column the lower one's child),
 * each beam a child of its supports. A beam's own quantities are only its
 * directly applied load by case; incoming beam-end reactions are separate
 * children. `across` hands each support that end's simple-span reaction,
 * case by case (a uniform load splits evenly, an off-centre point load
 * doesn't). Built once per frame read and pack set
 * (the live load reads the set).
 */
function build(model: ModelState): Built {
  const frame = frameOf(model);
  const set = activePackSet();
  let perSet = builtCache.get(frame);
  if (!perSet) {
    perSet = new WeakMap();
    builtCache.set(frame, perSet);
  }
  const units = unitSystemOf(model);
  const connectorToleranceMm = model.settings.connectorToleranceMm;
  const hit = perSet.get(set);
  if (hit && hit.units === units && hit.connectorToleranceMm === connectorToleranceMm) return hit;
  const problems: string[] = [];
  warnOnConflictingSections(frame, problems);
  for (const id of frame.unplaced) problems.push(`${id} has no placement with a level, so the Structural pack can't place it in the load path`);
  const columnBuckets = columnBucketsOf(frame);
  const beamBuckets = new BeamBuckets(frame.beams, 2000);
  const beamById = new Map(frame.beams.map((beam) => [beam.id, beam]));
  // Explicit beam-to-girder support references use the same project connector
  // tolerance as other model connection checks.
  const toleranceMm = connectorToleranceMm;
  const supports = new Map<string, { readonly start: MemberSupport | null; readonly end: MemberSupport | null }>();
  for (const beam of frame.beams) {
    const start = beamSupportAt(beam, "start", columnBuckets, beamBuckets, beamById, toleranceMm);
    const end = beamSupportAt(beam, "end", columnBuckets, beamBuckets, beamById, toleranceMm);
    if (start.reason) problems.push(start.reason);
    if (end.reason) problems.push(end.reason);
    supports.set(beam.id, { start: start.support, end: end.support });
  }
  const dependencies = dependencyOrder(frame.beams, supports);
  for (const id of dependencies.blocked) {
    const beam = beamById.get(id);
    problems.push(`${beam?.label ?? id} is not analyzed or transferred because its beam-support dependencies contain a circular load path`);
  }
  const work = readBeams(model, frame, problems, units);

  const own = new Map<string, NetworkQuantities>();
  const shares = new Map<string, BeamShare>();
  const children = new Map<string, string[]>();
  const addChild = (parent: string, child: string) => {
    const list = children.get(parent);
    if (list) list.push(child);
    else children.set(parent, [child]);
  };
  const roots: string[] = [];
  const beams: BeamLoadResult[] = [];
  const unsupportedEnds: { beamId: string; end: "start" | "end"; load: Vector }[] = [];

  for (const beam of dependencies.order) {
    const w = work.get(beam.id);
    if (!w) continue;
    const span = fromCanonical("length", w.lengthM);
    const point = (c: LoadCase): PointLoad[] => w.points.filter((p) => p.loadCase === c).map((p) => ({ load: fromCanonical("force", p.newtons), at: fromCanonical("length", p.atM), label: p.from }));
    const uniform = (c: LoadCase) => fromCanonical("line_load", c === "dead" ? w.deadNPerM : c === "live" ? w.liveNPerM : 0);
    let start = ZERO;
    let end = ZERO;
    let live: ReturnType<typeof simpleBeam> | undefined;
    let diagram: ReturnType<typeof simpleBeamWithShear>;
    try {
      if (w.beam.invalidElasticModulus) {
        const message = "the explicitly supplied modulus of elasticity (E) must be a finite number greater than zero";
        problems.push(`${w.beam.label}: deflection omitted: ${message}`);
      }
      let stiffness: { readonly elasticModulus: Quantity<"stress">; readonly momentOfInertia: Quantity<"second_moment_of_area"> } | undefined;
      if (w.beam.elasticModulus !== null && w.beam.section !== null) {
        const E = w.beam.elasticModulus;
        const I = w.beam.section.ix;
        if (I === null) {
          problems.push(`${w.beam.label}: deflection omitted: section "${w.beam.sectionName}" was given without its moment of inertia. Add its published ix to the section's dimensions`);
        } else if (!(Number.isFinite(E) && E > 0)) {
          const message = "The modulus of elasticity (E) must be a finite number greater than zero";
          console.error("[struct.load_path] deflection omitted", { beamId: w.beam.id, message });
          problems.push(`${w.beam.label}: deflection omitted: ${message}`);
        } else if (!(Number.isFinite(E * I) && E * I > 0)) {
          const message = "The flexural rigidity (E·I) must be finite and greater than zero";
          console.error("[struct.load_path] deflection omitted", { beamId: w.beam.id, message });
          problems.push(`${w.beam.label}: deflection omitted: ${message}`);
        } else {
          stiffness = { elasticModulus: E, momentOfInertia: I };
        }
      }
      for (const c of LOAD_CASES) {
        let r: ReturnType<typeof simpleBeam>;
        const base = { span, uniform: uniform(c), pointLoads: point(c) };
        if (c === "live" && stiffness && !w.liveIncomplete) {
          try {
            r = simpleBeam({ ...base, ...stiffness });
            live = r;
          } catch (err) {
            if (!(err instanceof SimpleBeamInputError)) throw err;
            r = simpleBeam(base);
            live = r;
            console.error("[struct.load_path] live deflection omitted", { beamId: w.beam.id, message: err.message });
            problems.push(`${w.beam.label}: live-load deflection omitted: ${err.message}`);
          }
        } else {
          r = simpleBeam(base);
          if (c === "live") live = r;
        }
        start = addVectors(start, vectorOf(c, r.startReaction));
        end = addVectors(end, vectorOf(c, r.endReaction));
      }
      const totalInput = { span, uniform: fromCanonical("line_load", w.deadNPerM + w.liveNPerM), pointLoads: w.points.map((p) => ({ load: fromCanonical("force", p.newtons), at: fromCanonical("length", p.atM), label: p.from })) };
      if (stiffness) {
        try {
          diagram = simpleBeamWithShear({ ...totalInput, ...stiffness });
        } catch (err) {
          if (!(err instanceof SimpleBeamInputError)) throw err;
          diagram = simpleBeamWithShear(totalInput);
          console.error("[struct.load_path] total deflection omitted", { beamId: w.beam.id, message: err.message });
          problems.push(`${w.beam.label}: total-load deflection omitted: ${err.message}`);
        }
      } else {
        diagram = simpleBeamWithShear(totalInput);
      }
    } catch (err) {
      if (!(err instanceof SimpleBeamInputError)) throw err;
      console.error("[struct.load_path] beam skipped", { beamId: w.beam.id, message: err.message });
      problems.push(`${w.beam.label}: ${err.message}`);
      continue;
    }
    const { result: all, maxShear } = diagram;
    const endSupports = supports.get(w.beam.id) ?? { start: null, end: null };
    const startSupport = endSupports.start;
    const endSupport = endSupports.end;
    const directPoints = w.points.filter((p) => p.sourceMemberId === undefined);
    const direct: Vector = {
      dead: w.deadNPerM * w.lengthM + directPoints.filter((p) => p.loadCase === "dead").reduce((sum, p) => sum + p.newtons, 0),
      live: w.liveNPerM * w.lengthM + directPoints.filter((p) => p.loadCase === "live").reduce((sum, p) => sum + p.newtons, 0),
      equipment: directPoints.filter((p) => p.loadCase === "equipment").reduce((sum, p) => sum + p.newtons, 0),
    };
    // Incoming reactions are separate network children. Store only loads
    // applied directly to this beam or they would be counted twice.
    own.set(w.beam.id, toQuantities(direct));
    shares.set(w.beam.id, { startSupport, endSupport, start, end });
    if (startSupport) addChild(startSupport.id, w.beam.id);
    else unsupportedEnds.push({ beamId: w.beam.id, end: "start", load: start });
    if (endSupport && endSupport.id !== startSupport?.id) addChild(endSupport.id, w.beam.id);
    else if (!endSupport) unsupportedEnds.push({ beamId: w.beam.id, end: "end", load: end });
    if (!startSupport && !endSupport) roots.push(w.beam.id);
    beams.push({
      id: w.beam.id,
      label: w.beam.label,
      span,
      uniformDead: fromCanonical("line_load", w.deadNPerM),
      uniformLive: fromCanonical("line_load", w.liveNPerM),
      pointLoads: w.points.map((p) => ({ from: p.from, load: fromCanonical("force", p.newtons), at: fromCanonical("length", p.atM), loadCase: p.loadCase, ...(p.sourceMemberId ? { sourceMemberId: p.sourceMemberId } : {}), ...(p.sourceEnd ? { sourceEnd: p.sourceEnd } : {}) })),
      startSupport,
      endSupport,
      startColumnId: startSupport?.kind === "column" ? startSupport.id : null,
      endColumnId: endSupport?.kind === "column" ? endSupport.id : null,
      startReaction: loads(start),
      endReaction: loads(end),
      maxMoment: all.maxMoment,
      maxMomentAt: all.maxMomentAt,
      maxShear,
      ...(all.maxDeflection !== undefined && all.maxDeflectionAt !== undefined
        ? { maxDeflection: all.maxDeflection, maxDeflectionAt: all.maxDeflectionAt }
        : {}),
      ...(live?.maxDeflection !== undefined && live.maxDeflectionAt !== undefined
        ? { maxLiveDeflection: live.maxDeflection, maxLiveDeflectionAt: live.maxDeflectionAt }
        : {}),
    });
    // A receiving girder is processed after its supported beams. Keep every end
    // reaction as a separate point action with its case and source provenance.
    for (const [endName, support, reaction] of [["start", startSupport, start], ["end", endSupport, end]] as const) {
      if (support?.kind !== "girder") continue;
      const target = work.get(support.id);
      if (!target) continue;
      for (const loadCase of LOAD_CASES) {
        const newtons = reaction[loadCase];
        if (newtons === 0) continue;
        target.points.push({
          from: `${w.beam.label} ${endName} reaction`,
          newtons,
          atM: to(support.station, "m"),
          loadCase,
          sourceMemberId: w.beam.id,
          sourceEnd: endName,
        });
      }
    }
  }

  const bearsOn = columnBearings(frame);
  for (const c of frame.columns) {
    const heightM = Math.max(0, c.topZMm - c.baseZMm) / 1000;
    if (!c.section) problems.push(`${c.label}'s section "${c.sectionName}" isn't in the catalogue, so its own weight isn't counted`);
    own.set(c.id, toQuantities({ ...ZERO, dead: (c.section?.weight ?? 0) * heightM }));
    const on = bearsOn.get(c.id) ?? null;
    if (on) addChild(on.id, c.id);
    else roots.push(c.id);
  }
  // Each loaded pedestal passes its column reactions to its own foundation.
  const pedestalOn = pedestalFootings(frame.footings);
  for (const [pedestalId, footingId] of pedestalOn) if (children.has(pedestalId)) addChild(footingId, pedestalId);
  roots.unshift(...frame.footings.filter((f) => children.has(f.id) && !pedestalOn.has(f.id)).map((f) => f.id));

  const network: NetworkAdapter<string, NetworkQuantities> = {
    roots: () => roots,
    children: (n) => children.get(n) ?? [],
    ownQuantities: (n) => own.get(n),
    across: (child, parent, total) => {
      const sh = shares.get(child);
      if (!sh || sh.startSupport?.id === sh.endSupport?.id) return total;
      const part = parent === sh.startSupport?.id ? sh.start : parent === sh.endSupport?.id ? sh.end : null;
      if (!part) return total;
      const whole = addVectors(sh.start, sh.end);
      const out: Record<string, number> = {};
      for (const [key, v] of Object.entries(total)) {
        const c = CASE_OF_KEY.get(key);
        out[key] = c === undefined ? v : whole[c] === 0 ? 0 : (v * part[c]) / whole[c];
      }
      return out;
    },
  };
  const built: Built = { beams, network, bearsOn, unsupportedEnds, problems, units, connectorToleranceMm };
  perSet.set(set, built);
  return built;
}

const builtCache = new WeakMap<Frame, WeakMap<object, Built>>();

/** The network-to-total the pack contributes for `struct.gravity_load`: the kernel walks and totals it (`serviceNetworkTotals`). */
export const LOAD_PATH_AGGREGATION: NetworkAggregation = {
  quantities: [LOAD_KEYS.dead, LOAD_KEYS.live, LOAD_KEYS.equipment],
  direction: "downward",
  over: ["physical"],
  network: (model) => {
    const frame = frameOf(model);
    return frame.columns.length === 0 && frame.beams.length === 0 ? null : build(model).network;
  },
};

export const LOAD_PATH_ADAPTER: NetworkAdapterItem = { id: LOAD_PATH_ADAPTER_ID, aggregation: LOAD_PATH_AGGREGATION };

/**
 * The load path of a model, totalled by the kernel through the service's
 * network (`serviceNetworkTotals`), so it is only computed where the
 * Structural pack is in force: every footing's, column's and beam's loads by
 * case.
 */
export function structuralLoadPath(model: ModelState): LoadPathResult {
  const built = build(model);
  const problems = [...built.problems];
  const walked = serviceNetworkTotals(model, GRAVITY_LOAD_SERVICE_ID);
  if (!walked.ok) problems.push(`The gravity load path wasn't totalled: ${walked.reason}`);
  const total = (n: string) => loads(fromQuantities(walked.ok ? walked.totals.get(n) : undefined));
  const frame = frameOf(model);
  const onFooting = new Map<string, string[]>();
  const pedestalOn = pedestalFootings(frame.footings);
  for (const c of frame.columns) {
    const on = built.bearsOn.get(c.id);
    if (!on || on.kind === "column") continue;
    onFooting.set(on.id, [...(onFooting.get(on.id) ?? []), c.id]);
    // A column on a pedestal also reaches the footing under it.
    const under = pedestalOn.get(on.id);
    if (under) onFooting.set(under, [...(onFooting.get(under) ?? []), c.id]);
  }
  const reaction = (f: FrameFooting): FootingLoadResult => ({ id: f.id, label: f.label, columnIds: onFooting.get(f.id) ?? [], load: total(f.id) });
  return {
    beams: built.beams,
    columns: frame.columns.map((c) => ({ id: c.id, label: c.label, bearsOn: built.bearsOn.get(c.id) ?? null, load: total(c.id) })),
    footings: frame.footings.filter(f => !f.pedestal).map(reaction),
    pedestals: frame.footings.filter(f => f.pedestal).map(reaction),
    unsupportedBeamEnds: built.unsupportedEnds.map((u) => ({ beamId: u.beamId, end: u.end, load: loads(walked.ok ? u.load : ZERO) })),
    problems,
    basis: LOAD_PATH_BASIS,
  };
}
