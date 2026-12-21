// SPDX-License-Identifier: Apache-2.0
/**
 * Duct sound: what each piece of a path takes off per octave band, and what is
 * left in the room. A steady engineering estimate from published tables, not a
 * measurement and not a rating.
 *
 * Every element answers twice per band: `db`, the published attenuation or null
 * when there is none to give, and `atLeast`, the minimum supported loss.
 * Missing manufacturer data could hide a gain. Without a minimum there is
 * no upper bound on the sound reaching the room.
 */
import { DEFAULT_UNIT_SYSTEM, lengthText, paperLengthText, paperSizeText, type UnitSystem } from "@permitzip/bim-kernel";
import type { Citation } from "@permitzip/bim-calc";
import {
  bandAt,
  bandWords,
  eachBand,
  OCTAVE_BANDS_HZ,
  SPEECH_BAND_INDEXES,
  sumDb,
  type BandValues,
} from "./bands";
import {
  A_WEIGHTING_DB,
  END_REFLECTION,
  END_REFLECTION_MIN_DIAMETERS,
  FLANKING_LIMIT_DB,
  LINED_DUCT,
  LINED_ELBOW,
  LINED_MAX_VELOCITY_FPM,
  LINED_SHADED_MAX_FT,
  naturalPerFt,
  NC_CURVES,
  REL_SPL,
  REL_SPL_DISTANCES_FT,
  SOUND_CITES,
  TABLE_LINER_IN,
  UNLINED_ELBOW_DB,
  type EndMounting,
} from "./tables";

// ------------------------------------------------------------------ path

/** The clear size air sees, inside any liner. */
export type ClearSize = { readonly widthIn: number; readonly heightIn: number } | { readonly diameterIn: number };

interface PieceBase {
  readonly label: string;
  readonly elementId?: string;
}
export interface DuctPiece extends PieceBase {
  readonly kind: "duct";
  readonly size: ClearSize;
  readonly lengthFt: number;
  /** 0: unlined. */
  readonly linerIn: number;
  readonly velocityFpm?: number;
  readonly flex?: boolean;
  /** External glass fiber, as specified by Table C-33. */
  readonly wrapped?: boolean;
}
export interface ElbowPiece extends PieceBase {
  readonly kind: "elbow";
  readonly shape: "rect" | "round";
  /** Clear dimension in the plane of the turn. Null: the model doesn't say which side turns. */
  readonly turnIn: number | null;
  readonly angleDeg: number;
  readonly linerIn: number;
  readonly vanes: boolean;
  /** Whether the duct on both sides is lined. Left out: read from the pieces before and after it. */
  readonly ductLinedBothSides?: boolean;
  /** The shorter length of lined duct beside it. Left out with `ductLinedBothSides` left out: read from the pieces before and after it. */
  readonly linedBesideFt?: number;
  /** In words, when the duct leaves at another size than it enters. Left out: read from the pieces before and after it. */
  readonly sizeChange?: string;
  readonly velocityFpm?: number;
}
export interface BranchPiece extends PieceBase {
  readonly kind: "branch";
  readonly branchAreaIn2: number;
  /** All the ducts leaving the split, this branch included. */
  readonly totalAreaIn2: number;
}
export interface EndReflectionPiece extends PieceBase {
  readonly kind: "end_reflection";
  readonly size: ClearSize;
  readonly mounting: EndMounting;
  /** Straight duct before the opening. Left out: read from the straight pieces just before it. */
  readonly straightFt?: number;
  readonly linearDiffuser?: boolean;
}
export interface PlenumPiece extends PieceBase {
  readonly kind: "plenum";
  readonly outletAreaFt2: number;
  /** Longest side of the opening the sound leaves by. */
  readonly outletLongestIn: number;
  readonly distanceFt: number;
  /** Between the line joining the openings and the square-on direction from the opening the sound enters by. */
  readonly angleDeg: number;
  readonly surfaces: readonly SoundSurface[];
}
export interface DataPiece extends PieceBase {
  readonly kind: "data";
  readonly insertionLossDb: BandValues;
  readonly source: string;
}
/** A piece named by element id that couldn't be read, with why. */
export interface UnreadPiece extends PieceBase {
  readonly kind: "unread";
  readonly why: string;
}
export type PathPiece = DuctPiece | ElbowPiece | BranchPiece | EndReflectionPiece | PlenumPiece | DataPiece | UnreadPiece;

export interface SoundSurface {
  readonly name: string;
  readonly areaFt2: number;
  /** 63 to 8000 Hz. */
  readonly absorption: BandValues;
}

export interface PieceResult {
  readonly kind: PathPiece["kind"];
  readonly label: string;
  readonly elementId?: string;
  /** Attenuation, dB, 63 to 8000 Hz. Null: withheld, and `withheld` says why. */
  readonly db: BandValues;
  /** What still counts toward the upper limit where `db` is null. */
  readonly atLeast: BandValues;
  readonly withheld: readonly string[];
  readonly notes: readonly string[];
  readonly cite: readonly Citation[];
}

export interface PathResult {
  readonly pieces: readonly PieceResult[];
  readonly db: BandValues;
  readonly atLeast: BandValues;
  /** Bands where the 50 dB flanking limit took over. */
  readonly flankingLimited: readonly number[];
}

/** Drawn lengths are rounded to the millimeter. */
const LINED_BESIDE_TOLERANCE_IN = 0.1;

const none = (): (number | null)[] => eachBand(() => null);
const MM_PER_IN = 25.4;
const MM_PER_FT = 304.8;
const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance;

function withheld(piece: PathPiece, why: string, cite: readonly Citation[] = []): PieceResult {
  return result(piece, none(), none(), { withheld: [why], cite });
}
function result(
  piece: PathPiece,
  db: BandValues,
  atLeast: BandValues,
  more: { readonly withheld?: readonly string[]; readonly notes?: readonly string[]; readonly cite: readonly Citation[] },
): PieceResult {
  return {
    kind: piece.kind,
    label: piece.label,
    ...(piece.elementId !== undefined ? { elementId: piece.elementId } : {}),
    db,
    atLeast,
    withheld: more.withheld ?? [],
    notes: more.notes ?? [],
    cite: more.cite,
  };
}
const known = (piece: PathPiece, db: readonly number[], cite: readonly Citation[], notes: readonly string[] = []) => result(piece, db, db, { cite, notes });

export function clearSizeText(size: ClearSize, units: UnitSystem): string {
  return "diameterIn" in size
    ? `${paperLengthText(size.diameterIn * MM_PER_IN, units)} round`
    : paperSizeText(size.widthIn * MM_PER_IN, size.heightIn * MM_PER_IN, units);
}

interface LinedLookup {
  readonly perFt: readonly number[];
  readonly shaded1k: boolean;
}

function between<T extends { readonly at: number }>(rows: readonly T[], at: number): { readonly low: T; readonly high: T; readonly t: number } | null {
  const e = 1e-6;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const next = rows[i + 1];
    if (!row) continue;
    if (near(row.at, at, e)) return { low: row, high: row, t: 0 };
    if (next && at > row.at && at < next.at - e) return { low: row, high: next, t: (at - row.at) / (next.at - row.at) };
  }
  return null;
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Table C-34 at a size between its rows: straight-line between sizes, by short side and then by proportion. Null outside the table. */
export function linedPerFt(shortIn: number, longIn: number): LinedLookup | null {
  const aspect = longIn / shortIn;
  const inRow = (rows: (typeof LINED_DUCT)[number]): LinedLookup | null => {
    const hit = between(rows.rows.map((r) => ({ ...r, at: r.longIn })), aspect * rows.shortIn);
    if (!hit) return null;
    return {
      perFt: hit.low.perFt.map((v, i) => mix(v, hit.high.perFt[i] ?? v, hit.t)),
      shaded1k: hit.low.shaded1k || (hit.t > 0 && hit.high.shaded1k),
    };
  };
  const hit = between(LINED_DUCT.map((r) => ({ row: r, at: r.shortIn })), shortIn);
  if (!hit) return null;
  const low = inRow(hit.low.row);
  const high = hit.t > 0 ? inRow(hit.high.row) : low;
  if (!low || !high) return null;
  return { perFt: low.perFt.map((v, i) => mix(v, high.perFt[i] ?? v, hit.t)), shaded1k: low.shaded1k || high.shaded1k };
}

/** The straight run so far: Table C-34's shaded cells count 10 ft of it at most, until the duct turns. */
interface RunSoFar {
  shadedFt: number;
}

function ductResult(piece: DuctPiece, run: RunSoFar, units: UnitSystem): PieceResult {
  const size = clearSizeText(piece.size, units);
  if (piece.flex) return withheld(piece, `Flexible duct: no published value here. Give the manufacturer's insertion loss for ${size} by ${lengthText(piece.lengthFt * MM_PER_FT, units)}.`);
  if ("diameterIn" in piece.size) {
    return withheld(
      piece,
      `${size} duct: the published tables cover rectangular duct only (UFC 3-450-01 C-10.2.4.4 rules out round). Give the manufacturer's insertion loss.`,
      [SOUND_CITES.natural],
    );
  }
  const { widthIn, heightIn } = piece.size;
  const perimeterOverArea = (2 * (widthIn + heightIn)) / (widthIn * heightIn);
  const [n63, n125, nUp] = naturalPerFt(perimeterOverArea);
  const natural = eachBand((b) => (b === 0 ? n63 : b === 1 ? n125 : nUp) * (piece.wrapped ? 2 : 1) * piece.lengthFt);
  if (piece.linerIn <= 0) return known(piece, natural, [SOUND_CITES.natural]);

  const cite = [SOUND_CITES.natural, SOUND_CITES.lined];
  if (!near(piece.linerIn, TABLE_LINER_IN, 0.05)) {
    return withheld(piece, `The published lined duct table is for a 1 in. liner; this one is ${paperLengthText(piece.linerIn * MM_PER_IN, units)}. Give the liner manufacturer's insertion loss.`, cite);
  }
  if (piece.velocityFpm !== undefined && piece.velocityFpm >= LINED_MAX_VELOCITY_FPM) {
    return withheld(piece, `The lined duct table is for airflow under 2,000 fpm; this duct runs at ${Math.round(piece.velocityFpm).toLocaleString("en-US")} fpm.`, cite);
  }
  const lookup = linedPerFt(Math.min(widthIn, heightIn), Math.max(widthIn, heightIn));
  if (!lookup) {
    return withheld(piece, `${size} clear inside is outside the lined duct table (4 to 48 in. on the short side, up to 3 times as long, 2.5 times at 4 in.).`, cite);
  }
  const room = Math.max(0, LINED_SHADED_MAX_FT - run.shadedFt);
  const shadedFt = Math.min(piece.lengthFt, room);
  run.shadedFt += piece.lengthFt;
  const db = eachBand((b) => {
    const perFt = lookup.perFt[b];
    if (perFt === undefined) return null;
    const shaded = b >= 5 || (b === 4 && lookup.shaded1k);
    return (natural[b] ?? 0) + perFt * (shaded ? shadedFt : piece.lengthFt);
  });
  const notes = shadedFt < piece.lengthFt - 1e-6 ? [`High bands count ${lengthText(shadedFt * MM_PER_FT, units)} of ${lengthText(piece.lengthFt * MM_PER_FT, units)}: the table allows 10 ft between turns.`] : [];
  return result(piece, db, db.map((v, b) => v ?? natural[b] ?? 0), {
    cite,
    notes,
    withheld: ["The lined duct table has no 8000 Hz column."],
  });
}

/** What the path says of the duct on each side of an elbow. */
interface Beside {
  readonly lined: boolean;
  readonly linedFt: number;
  readonly velocityFpm: number;
  readonly sizeChange?: string;
}
const sides = (size: ClearSize): readonly number[] => ("diameterIn" in size ? [size.diameterIn] : [size.widthIn, size.heightIn].sort((a, b) => a - b));
/** "20 x 20 in. to 20 x 6 in.", or undefined when both are one size, whichever way each is written. */
export function sizeChangeText(from: ClearSize, to: ClearSize, units: UnitSystem): string | undefined {
  const a = sides(from);
  const b = sides(to);
  const same = a.length === b.length && a.every((v, i) => near(v, b[i] ?? 0, 0.5));
  return same ? undefined : `${clearSizeText(from, units)} to ${clearSizeText(to, units)}`;
}
function besideElbow(path: readonly PathPiece[], i: number, units: UnitSystem): Beside {
  /** Lined duct in a row from the elbow outward; another lined elbow carries the lining on. */
  const linedFt = (step: 1 | -1): number => {
    // A declaration can describe an omitted leg, never overrule a known one.
    const side = path[i + step];
    if (side?.kind !== "duct" && side?.kind !== "elbow") return Number.POSITIVE_INFINITY;
    let ft = 0;
    for (let k = i + step; ; k += step) {
      const p = path[k];
      if (!isLinedDuct(p)) return ft;
      if (p?.kind !== "duct") return Number.POSITIVE_INFINITY;
      ft += p.lengthFt;
    }
  };
  const before = path[i - 1];
  const after = path[i + 1];
  const change = before?.kind === "duct" && after?.kind === "duct" ? sizeChangeText(before.size, after.size, units) : undefined;
  return {
    lined: isLinedDuct(before) && isLinedDuct(after),
    linedFt: Math.min(linedFt(-1), linedFt(1)),
    velocityFpm: Math.max(...[before, after].map((p) => p?.kind === "duct" ? p.velocityFpm ?? 0 : 0)),
    ...(change !== undefined ? { sizeChange: change } : {}),
  };
}

function elbowResult(piece: ElbowPiece, beside: Beside, units: UnitSystem): PieceResult {
  const cite = [SOUND_CITES.elbow];
  if (!near(piece.angleDeg, 90, 2)) return withheld(piece, `The elbow table is for 90° turns; this one turns ${Math.round(piece.angleDeg)}°.`, cite);
  const change = piece.sizeChange ?? beside.sizeChange;
  if (change !== undefined) return withheld(piece, `This elbow changes size, ${change} clear. The elbow table is for one size through the turn. Give a tested insertion loss for the piece.`, cite);
  if (piece.linerIn <= 0) {
    if (piece.shape === "rect" && !piece.vanes) return withheld(piece, "The unlined elbow values are for round elbows and rectangular elbows with turning vanes; this one is rectangular with no vanes.", cite);
    return known(piece, UNLINED_ELBOW_DB, cite);
  }
  if (!near(piece.linerIn, TABLE_LINER_IN, 0.05)) return withheld(piece, `The lined elbow values are for a 1 in. liner; this one is ${paperLengthText(piece.linerIn * MM_PER_IN, units)}.`, cite);
  const speed = Math.max(piece.velocityFpm ?? 0, beside.velocityFpm);
  if (speed >= LINED_MAX_VELOCITY_FPM) {
    return withheld(piece, `The liner data is for airflow under 2,000 fpm; the turn or an adjacent duct runs at ${Math.round(speed).toLocaleString("en-US")} fpm.`, cite);
  }
  if (!(piece.ductLinedBothSides ?? beside.lined)) {
    return withheld(piece, "The lined elbow values need a 1 in. liner in the duct on both sides of the elbow as well. Line both legs, or add them to the path.", cite);
  }
  if (piece.turnIn === null) return withheld(piece, "Give the clear dimension in the plane of the turn; the part's connectors don't say which side turns.", cite);
  const linedFt = Math.min(piece.linedBesideFt ?? Number.POSITIVE_INFINITY, beside.linedFt);
  if (linedFt * 12 < piece.turnIn - LINED_BESIDE_TOLERANCE_IN) {
    return withheld(piece, `The lined elbow values are for lined duct on both sides, and one side has only ${paperLengthText(linedFt * MM_PER_FT, units)} of it, less than the ${paperLengthText(piece.turnIn * MM_PER_IN, units)} clear width of the turn (a limit this calc sets; the source gives no length). Give a tested insertion loss for the piece.`, cite);
  }
  const turn = Math.round(piece.turnIn);
  const row = LINED_ELBOW.find((r) => turn >= r.minIn && turn <= r.maxIn);
  if (!row) return withheld(piece, `${paperLengthText(piece.turnIn * MM_PER_IN, units)} clear in the plane of the turn is outside the lined elbow table (5 to 80 in.).`, cite);
  return known(piece, row.db, cite, [`${paperLengthText(piece.turnIn * MM_PER_IN, units)} clear in the plane of the turn`]);
}

function endReflectionResult(piece: EndReflectionPiece, path: readonly PathPiece[], i: number, units: UnitSystem): PieceResult {
  // A split, turn or size transition ends the straight leg. A stated length
  // can describe an omitted leg, but cannot lengthen one already in the path.
  let straightBeforeFt = 0;
  for (let k = i - 1; k >= 0; k--) {
    const leg = path[k];
    if (leg?.kind !== "duct" || leg.flex || sizeChangeText(leg.size, piece.size, units)) break;
    straightBeforeFt += leg.lengthFt;
  }
  const prev = path[i - 1];
  const cite = [SOUND_CITES.endReflection];
  if (prev?.kind === "duct" && prev.flex) return withheld(piece, "End reflection doesn't apply where flexible duct joins the outlet.", cite);
  const d = "diameterIn" in piece.size ? piece.size.diameterIn : (piece.size.widthIn + piece.size.heightIn) / 2;
  const stated = piece.straightFt ?? straightBeforeFt;
  const straight = prev?.kind === "duct" ? Math.min(stated, straightBeforeFt) : stated;
  const least = (END_REFLECTION_MIN_DIAMETERS * d) / 12;
  if (straight < least - 1e-6) {
    return withheld(piece, `End reflection needs at least 3 diameters of straight duct before the opening: ${lengthText(least * MM_PER_FT, units, { round: "up" })} here, and there is ${lengthText(straight * MM_PER_FT, units)}.`, cite);
  }
  const hit = between(END_REFLECTION[piece.mounting].map(([at, db]) => ({ at, db })), d);
  if (!hit) return withheld(piece, `${paperLengthText(d * MM_PER_IN, units)} mean width is outside the end reflection table (6 to 72 in.).`, cite);
  const share = piece.linearDiffuser ? 0.5 : 1;
  return known(piece, eachBand((b) => mix(hit.low.db[b] ?? 0, hit.high.db[b] ?? 0, hit.t) * share), cite, piece.linearDiffuser ? ["Half the table value, for a linear diffuser"] : []);
}

/** NASA SP-5108 7.3.4.1. Printed there without its minus sign; the attenuation is positive. */
function plenumResult(piece: PlenumPiece, units: UnitSystem): PieceResult {
  const cite = [SOUND_CITES.plenum];
  const total = piece.surfaces.reduce((sum, s) => sum + s.areaFt2, 0);
  const lowestHz = (SPEED_OF_SOUND_FPS * 12) / (2 * piece.outletLongestIn);
  const low: number[] = [];
  const noData: number[] = [];
  const nothing: number[] = [];
  const db = eachBand((b) => {
    if ((OCTAVE_BANDS_HZ[b] ?? 0) < lowestHz) {
      low.push(b);
      return null;
    }
    const absorbed = absorption(piece.surfaces, b);
    if (absorbed === null) {
      noData.push(b);
      return null;
    }
    const mean = Math.min(absorbed / total, 0.999);
    const roomConstant = (total * mean) / (1 - mean);
    const direct = Math.cos((piece.angleDeg * Math.PI) / 180) / (2 * Math.PI * piece.distanceFt ** 2);
    const share = piece.outletAreaFt2 * (Math.max(0, direct) + (roomConstant > 0 ? 1 / roomConstant : Number.POSITIVE_INFINITY));
    const loss = -10 * Math.log10(share);
    if (loss <= 0) {
      nothing.push(b);
      return null;
    }
    return loss;
  });
  const why: string[] = [];
  if (low.length > 0) why.push(`${bandWords(low)}: the wavelength is more than twice the ${paperLengthText(piece.outletLongestIn * MM_PER_IN, units)} opening, where the chamber equation isn't reliable (a limit this calc sets; the source gives none).`);
  if (noData.length > 0) why.push(`${bandWords(noData)}: a plenum surface has no absorption value.`);
  if (nothing.length > 0) why.push(`${bandWords(nothing)}: the plenum absorbs too little for the equation to give an attenuation.`);
  return result(piece, db, db, { cite, withheld: why });
}
/** At 70°F (UFC 3-450-01, Equation A-15). */
export const SPEED_OF_SOUND_FPS = 49.03 * Math.sqrt(460 + 70);

function dataResult(piece: DataPiece): PieceResult {
  const missing = OCTAVE_BANDS_HZ.flatMap((_, b) => (bandAt(piece.insertionLossDb, b) === null ? [b] : []));
  const db = eachBand((b) => bandAt(piece.insertionLossDb, b));
  return result(piece, db, db, {
    cite: [{ source: "method", code: "Entered data", edition: null, clause: piece.source, text: `Entered data: ${piece.source}` }],
    withheld: missing.length > 0 ? [`No value entered at ${bandWords(missing)}.`] : [],
  });
}

const isLinedDuct = (p: PathPiece | undefined): boolean => ((p?.kind === "duct" && !p.flex) || p?.kind === "elbow") && near(p.linerIn, TABLE_LINER_IN, 0.05);

/** Insertion losses are additive in dB, including negative values (gain). */
function sumLosses(values: BandValues): number | null {
  return values.every((v): v is number => v !== null) ? values.reduce((sum, v) => sum + v, 0) : null;
}

/** Attenuation along a path, in the order the sound meets the pieces. */
export function pathAttenuation(path: readonly PathPiece[], units: UnitSystem = DEFAULT_UNIT_SYSTEM): PathResult {
  let run: RunSoFar = { shadedFt: 0 };
  /** Attenuation in each connected length of duct; a plenum starts another. */
  const stretches: PieceResult[][] = [[]];
  const pieces = path.map((piece, i): PieceResult => {
    let r: PieceResult;
    switch (piece.kind) {
      case "duct":
        r = ductResult(piece, run, units);
        break;
      case "elbow":
        r = elbowResult(piece, besideElbow(path, i, units), units);
        run = { shadedFt: 0 };
        break;
      case "branch":
        r = known(piece, eachBand(() => 10 * Math.log10(piece.totalAreaIn2 / piece.branchAreaIn2)), [SOUND_CITES.branch]);
        break;
      case "end_reflection":
        r = endReflectionResult(piece, path, i, units);
        break;
      case "plenum":
        r = plenumResult(piece, units);
        run = { shadedFt: 0 };
        break;
      case "data":
        r = dataResult(piece);
        break;
      case "unread":
        r = withheld(piece, piece.why);
        break;
    }
    if (piece.kind === "plenum") stretches.push([r], []);
    else stretches[stretches.length - 1]?.push(r);
    return r;
  });

  const flankingLimited = new Set<number>();
  const totals = stretches.map((stretch) => {
    const connected = stretch[0]?.kind !== "plenum";
    return eachBand((b) => {
      // A cap on known attenuation cannot supply a missing value.
      const db = sumLosses(stretch.map((r) => bandAt(r.db, b)));
      const atLeast = sumLosses(stretch.map((r) => bandAt(r.atLeast, b)));
      if (connected && atLeast !== null && atLeast > FLANKING_LIMIT_DB) flankingLimited.add(b);
      const capped = (v: number | null) => connected && v !== null ? Math.min(v, FLANKING_LIMIT_DB) : v;
      return { db: capped(db), atLeast: capped(atLeast) };
    });
  });
  return {
    pieces,
    db: eachBand((b) => sumLosses(totals.map((t) => t[b]?.db ?? null))),
    atLeast: eachBand((b) => sumLosses(totals.map((t) => t[b]?.atLeast ?? null))),
    flankingLimited: [...flankingLimited].sort((a, b) => a - b),
  };
}

// ------------------------------------------------------------------ room

/** Absorption of a set of surfaces in one band, ft2; null when one of them has no value there. */
function absorption(surfaces: readonly SoundSurface[], band: number): number | null {
  let sum = 0;
  for (const s of surfaces) {
    const a = bandAt(s.absorption, band);
    if (a === null) return null;
    sum += a * s.areaFt2;
  }
  return sum;
}

/** Eight bands from the six a test report gives (or eight as given): UFC C-3.2 at the ends. */
export function absorptionBands(values: BandValues): BandValues {
  if (values.length === OCTAVE_BANDS_HZ.length) {
    return eachBand((b) => {
      const v = bandAt(values, b);
      if (v !== null) return v;
      if (b === 0) return scaled(bandAt(values, 1), 0.7);
      if (b === OCTAVE_BANDS_HZ.length - 1) return scaled(bandAt(values, b - 1), 0.8);
      return null;
    });
  }
  return [scaled(bandAt(values, 0), 0.7), ...values, scaled(bandAt(values, values.length - 1), 0.8)];
}
const scaled = (v: number | null, k: number) => (v === null ? null : v * k);

export function roomConstant(surfaces: readonly SoundSurface[]): BandValues {
  return eachBand((b) => absorption(surfaces, b));
}

/** Table C-2: sound pressure less sound power at a distance in a room, straight-line on the logs of both. Null outside the table. */
export function relativeSpl(roomConstantFt2: number, distanceFt: number): number | null {
  const byDistance = (values: readonly number[]): number | null => {
    const hit = between(REL_SPL_DISTANCES_FT.map((d, i) => ({ at: Math.log(d), db: values[i] ?? 0 })), Math.log(distanceFt));
    return hit ? mix(hit.low.db, hit.high.db, hit.t) : null;
  };
  const hit = between(REL_SPL.map(([r, values]) => ({ at: Math.log(r), values })), Math.log(roomConstantFt2));
  if (!hit) return null;
  const low = byDistance(hit.low.values);
  const high = byDistance(hit.high.values);
  return low === null || high === null ? null : mix(low, high, hit.t);
}

export interface Room {
  readonly distanceFt: number;
  /** ft2 of absorption, 63 to 8000 Hz. */
  readonly roomConstantFt2: BandValues;
}

/** Room factor per band, with why it is missing where it is. */
export function roomFactors(room: Room): { readonly db: BandValues; readonly withheld: readonly string[] } {
  const noData: number[] = [];
  const outside: number[] = [];
  const db = eachBand((b) => {
    const r = bandAt(room.roomConstantFt2, b);
    if (r === null) {
      noData.push(b);
      return null;
    }
    const v = r > 0 ? relativeSpl(r, room.distanceFt) : null;
    if (v === null) outside.push(b);
    return v;
  });
  return {
    db,
    withheld: [
      ...(noData.length > 0 ? [`${bandWords(noData)}: the room has no absorption value.`] : []),
      ...(outside.length > 0 ? [`${bandWords(outside)}: the room is outside the published table (100 to 20,000 ft² of absorption, 3 to 80 ft from the source).`] : []),
    ],
  };
}

// ------------------------------------------------------------------ levels

/** A level per band: its value, the most it can be, and what the known parts alone come to. */
export interface Levels {
  readonly db: BandValues;
  readonly atMost: BandValues;
  readonly atLeast: BandValues;
}

/** Adds levels by energy. Known sources always contribute to the lower bound. */
export function addLevels(parts: readonly Levels[]): Levels {
  const all = (pick: (l: Levels) => BandValues) =>
    eachBand((b) => {
      const values = parts.map((p) => bandAt(pick(p), b));
      return values.every((v): v is number => v !== null) ? sumDb(values) : null;
    });
  return {
    db: all((l) => l.db),
    atMost: all((l) => l.atMost),
    atLeast: eachBand((b) => sumDb(parts.flatMap((p) => bandAt(p.atLeast, b) ?? []))),
  };
}

/** Sound power less attenuation, plus the room factor, `count` times over. */
export function levelsInRoom(power: BandValues, path: PathResult | null, room: BandValues, count = 1): Levels {
  const more = 10 * Math.log10(count);
  const db = eachBand((b) => {
    const p = bandAt(power, b);
    const a = path ? bandAt(path.db, b) : 0;
    const r = bandAt(room, b);
    return p === null || a === null || r === null ? null : p - a + r + more;
  });
  return {
    db,
    atMost: eachBand((b) => {
      const p = bandAt(power, b);
      const r = bandAt(room, b);
      const a = path ? bandAt(path.atLeast, b) : 0;
      return p === null || a === null || r === null ? null : p - a + r + more;
    }),
    atLeast: db,
  };
}

/** A-weighted sum of the bands; null unless every band is known. */
export function dba(values: BandValues): number | null {
  const weighted = eachBand((b) => {
    const v = bandAt(values, b);
    return v === null ? null : v + (A_WEIGHTING_DB[b] ?? 0);
  });
  return weighted.every((v): v is number => v !== null) ? sumDb(weighted) : null;
}

export const NC_LOWEST = 15;
export const NC_HIGHEST = 65;
export interface NcValue {
  /** By the tangency method, between the curves. Held at 15 and 65, the lowest and highest curves here. */
  readonly value: number;
  readonly bandHz: number;
  readonly below: boolean;
  readonly above: boolean;
}

/** The highest NC curve the known bands touch. Null when no band is known. */
export function noiseCriterion(values: BandValues): NcValue | null {
  let best: NcValue | null = null;
  OCTAVE_BANDS_HZ.forEach((bandHz, b) => {
    const v = bandAt(values, b);
    if (v === null) return;
    const curve = NC_CURVES.map(([nc, levels]) => ({ at: levels[b] ?? 0, nc }));
    const first = curve[0];
    const last = curve[curve.length - 1];
    if (!first || !last) return;
    const below = v < first.at;
    const above = v > last.at;
    const hit = below || above ? null : between(curve, v);
    const value = below ? NC_LOWEST : above ? NC_HIGHEST : hit ? mix(hit.low.nc, hit.high.nc, hit.t) : NC_HIGHEST;
    if (!best || value > best.value || (value === best.value && best.below && !below) || (above && !best.above)) best = { value, bandHz, below, above };
  });
  return best;
}

export interface NoiseRating {
  /** Rounded up to a whole NC. Null when unknown bands could change it, or it falls off the curves. */
  readonly nc: number | null;
  readonly ncAtLeast: number | null;
  readonly ncAtMost: number | null;
  readonly governingHz: number | null;
  readonly dba: number | null;
  readonly dbaAtMost: number | null;
  readonly text: string;
}

const wholeNc = (v: number) => Math.ceil(v - 1e-9);

/** NC and dBA of the sound in a room, with limits where a band is missing. */
export function rateNoise(levels: Levels): NoiseRating {
  const missing = OCTAVE_BANDS_HZ.flatMap((_, b) => (bandAt(levels.db, b) === null ? [b] : []));
  const unlimited = OCTAVE_BANDS_HZ.flatMap((_, b) => (bandAt(levels.atMost, b) === null ? [b] : []));
  const least = noiseCriterion(levels.atLeast);
  const most = unlimited.length === 0 ? noiseCriterion(levels.atMost) : null;
  const ncAtLeast = least && !least.below ? wholeNc(least.value) : null;
  const ncAtMost = most && !most.above ? wholeNc(most.value) : null;
  const settled = least && most && least.below === most.below && least.above === most.above && wholeNc(least.value) === wholeNc(most.value);
  const nc = settled && !least.below && !least.above ? wholeNc(least.value) : null;
  const text = ((): string => {
    if (!least) return "NC withheld: no octave band is known";
    if (settled && least.below) return `Below NC-${NC_LOWEST}`;
    if (least.above) return `Above NC-${NC_HIGHEST}`;
    if (nc !== null) return `NC-${nc}`;
    if (!most) return `${least.below ? "NC withheld" : `At least NC-${wholeNc(least.value)}`}: ${bandWords(unlimited)} not known`;
    const high = most.above ? `above NC-${NC_HIGHEST}` : `NC-${wholeNc(most.value)}`;
    return `${least.below ? `Below NC-${NC_LOWEST}` : `NC-${wholeNc(least.value)}`} from the known bands, and at most ${high}: ${bandWords(missing)} withheld`;
  })();
  return { nc, ncAtLeast, ncAtMost, governingHz: least && !least.below ? least.bandHz : null, dba: dba(levels.db), dbaAtMost: dba(levels.atMost), text };
}

export type TargetVerdict = "met" | "over" | "not_proven";

/** Met only when the most the sound can be is within the target; over only when what is known already passes it. */
export function againstTarget(target: { readonly nc?: number; readonly dba?: number }, rating: NoiseRating, levels: Levels): TargetVerdict {
  const verdicts: TargetVerdict[] = [];
  if (target.nc !== undefined) {
    const least = noiseCriterion(levels.atLeast);
    const over = least !== null && !least.below && (wholeNc(least.value) > target.nc || (least.above && target.nc <= NC_HIGHEST));
    const met = rating.ncAtMost !== null && rating.ncAtMost <= target.nc;
    verdicts.push(over ? "over" : met ? "met" : "not_proven");
  }
  if (target.dba !== undefined) {
    const knownSum = sumDb(eachBand((b) => b).flatMap((b) => {
      const v = bandAt(levels.atLeast, b);
      return v === null ? [] : [v + (A_WEIGHTING_DB[b] ?? 0)];
    }));
    const over = knownSum !== null && knownSum > target.dba + 1e-9;
    const met = rating.dbaAtMost !== null && rating.dbaAtMost <= target.dba + 1e-9;
    verdicts.push(over ? "over" : met ? "met" : "not_proven");
  }
  if (verdicts.includes("over")) return "over";
  return verdicts.includes("not_proven") || verdicts.length === 0 ? "not_proven" : "met";
}

// ------------------------------------------------------------------ room to room

/**
 * Sound power into an opening in a room, from the room's sound pressure:
 * the incident power behind Equation C-4, p2 S / 4, with the 10.3 dB between
 * ft2 and m2.
 */
export function openingPower(levelDb: BandValues, openingFt2: number): BandValues {
  return eachBand((b) => {
    const v = bandAt(levelDb, b);
    return v === null ? null : v + 10 * Math.log10(openingFt2 / 4) - 10 * Math.log10(FT2_PER_M2);
  });
}
const FT2_PER_M2 = 1 / 0.3048 ** 2;

/** Equation C-4: the receiving room's level beside an area with a known transmission loss. */
export function throughArea(levelDb: BandValues, areaFt2: number, lossDb: BandValues, roomConstantFt2: BandValues): Levels {
  const db = eachBand((b) => {
    const level = bandAt(levelDb, b);
    const loss = bandAt(lossDb, b);
    const r = bandAt(roomConstantFt2, b);
    return level === null || loss === null || r === null || r <= 0 ? null : level - loss + 10 * Math.log10(0.25 + areaFt2 / r);
  });
  return { db, atMost: db, atLeast: db };
}

/** Mean of the four speech bands (500 to 4000 Hz); null unless all four are known. */
export function speechMean(values: BandValues): number | null {
  const picked = SPEECH_BAND_INDEXES.map((b) => bandAt(values, b));
  return picked.every((v): v is number => v !== null) ? picked.reduce((a, v) => a + v, 0) / picked.length : null;
}
