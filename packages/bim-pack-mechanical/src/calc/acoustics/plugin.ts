// SPDX-License-Identifier: Apache-2.0
import { defineCalc, type CalcIssue, type CalcStep, type CalcValue, type Citation } from "@permitzip/bim-calc";
import { unitSystemOf, type ModelState } from "@permitzip/bim-kernel";
import { z } from "zod";
import { BAND_COUNT, bandAt, bandWords, eachBand, OCTAVE_BANDS_HZ, round1OrNull, type BandValues } from "./bands";
import {
  absorptionBands,
  addLevels,
  againstTarget,
  levelsInRoom,
  openingPower,
  pathAttenuation,
  rateNoise,
  roomConstant,
  roomFactors,
  speechMean,
  throughArea,
  type Levels,
  type NoiseRating,
  type PathPiece,
  type PathResult,
  type SoundSurface,
  type TargetVerdict,
} from "./engine";
import { pieceFromModel, SOUND_MODEL_KINDS } from "./model";
import { FLANKING_LIMIT_DB, SOUND_CITES } from "./tables";

/**
 * `mech.duct_acoustics` and `mech.room_crosstalk`: what a duct path takes off
 * per octave band, the sound left in a room, and how much sound passes between
 * two rooms by their return openings and the ceiling plenum. The arithmetic is
 * in engine.ts, the published coefficients in tables.ts.
 */

const text = z.string().trim().min(1).max(500);
const positive = z.number().positive().finite();
const nonnegative = z.number().nonnegative().finite();
const level = z.number().min(-50).max(200).nullable();
const bands = z.array(level).length(BAND_COUNT).describe("dB at 63, 125, 250, 500, 1000, 2000, 4000 and 8000 Hz. Null where there is no value.");
const losses = z.array(z.number().min(-20).max(120).nullable()).length(BAND_COUNT).describe("dB at 63 to 8000 Hz. Null where there is no value.");
const absorptionInput = z.array(z.number().min(0).max(1.5).nullable()).refine((v) => v.length === 6 || v.length === BAND_COUNT, {
  message: "Give six values (125 to 4000 Hz) or eight (63 to 8000 Hz).",
});
const surface = z.object({ name: text, area_ft2: positive, absorption: absorptionInput, source: text.describe("Where the absorption values come from.") }).strict();
const surfaces = z.array(surface).min(1).max(100);

const clearSize = {
  clear_width_in: positive.optional().describe("Inside any liner, in."),
  clear_height_in: positive.optional(),
  clear_diameter_in: positive.optional(),
};
type ClearInput = { clear_width_in?: number | undefined; clear_height_in?: number | undefined; clear_diameter_in?: number | undefined };
const oneSize = (v: ClearInput) => v.clear_diameter_in !== undefined
  ? v.clear_width_in === undefined && v.clear_height_in === undefined
  : v.clear_width_in !== undefined && v.clear_height_in !== undefined;
const SIZE_MESSAGE = { message: "Give clear_width_in and clear_height_in, or clear_diameter_in." };
const label = text.optional();

const pathItem = z.union([
  z.object({
    kind: z.literal("duct"), label, ...clearSize, length_ft: nonnegative, liner_in: nonnegative.default(0),
    velocity_fpm: nonnegative.optional(), flex: z.boolean().optional(), wrapped: z.boolean().optional().describe("Confirmed external glass fiber insulation (Table C-33)."),
  }).strict().refine(oneSize, SIZE_MESSAGE),
  z.object({
    kind: z.literal("elbow"), label, shape: z.enum(["rect", "round"]).default("rect"),
    turn_dimension_in: positive.describe("Clear dimension in the plane of the turn, in."),
    angle_deg: z.number().min(0).max(180).default(90), liner_in: nonnegative.default(0), vanes: z.boolean().default(false),
    duct_lined_both_sides: z.boolean().optional().describe("Left out: read from the pieces before and after it."), velocity_fpm: nonnegative.optional(),
  }).strict(),
  z.object({ kind: z.literal("branch"), label, branch_area_in2: positive, total_area_in2: positive.describe("Every duct leaving the split, this branch included.") }).strict()
    .refine((v) => v.total_area_in2 >= v.branch_area_in2, { message: "total_area_in2 counts every duct leaving the split, so it can't be less than the branch." }),
  z.object({
    kind: z.literal("end_reflection"), label, ...clearSize, mounting: z.enum(["acoustic_ceiling", "hard_surface"]),
    straight_before_ft: nonnegative.optional().describe("Left out: the straight pieces just before it."), linear_diffuser: z.boolean().optional(),
  }).strict().refine(oneSize, SIZE_MESSAGE),
  z.object({
    kind: z.literal("plenum"), label, outlet_width_in: positive, outlet_height_in: positive, distance_ft: positive.describe("Between the two openings."),
    angle_deg: z.number().min(0).max(90), surfaces,
  }).strict(),
  z.object({ kind: z.literal("data"), label: text, insertion_loss_db: losses, source: text }).strict(),
  z.object({
    kind: z.literal("element"), element_id: text, label, liner_in: nonnegative.optional(), turn_dimension_in: positive.optional(),
    vanes: z.boolean().optional(), duct_lined_both_sides: z.boolean().optional(),
  }).strict(),
]);
const path = z.array(pathItem).max(200).superRefine((items, ctx) => {
  const seen = new Set<string>();
  items.forEach((piece, i) => {
    if (piece.kind === "element") {
      if (seen.has(piece.element_id)) ctx.addIssue({ code: "custom", path: [i, "element_id"], message: "This element is already included in this sound path." });
      seen.add(piece.element_id);
    }
    const next = items[i + 1];
    if (piece.kind === "end_reflection" && next && next.kind !== "plenum") {
      ctx.addIssue({ code: "custom", path: [i], message: "End reflection belongs once at the outlet of a duct, into a room or plenum." });
    }
  });
});
type PathInput = z.output<typeof path>;

const roomFields = {
  distance_ft: positive.describe("From the opening to the listener."),
  surfaces: surfaces.optional(),
  room_constant_ft2: z.array(positive.nullable()).length(BAND_COUNT).optional().describe("ft² of absorption at 63 to 8000 Hz, instead of surfaces."),
};
const oneRoom = (v: { surfaces?: unknown; room_constant_ft2?: unknown }) => (v.surfaces !== undefined) !== (v.room_constant_ft2 !== undefined);
const ROOM_MESSAGE = { message: "Describe the room by its surfaces or by room_constant_ft2, not both." };
const room = z.object(roomFields).strict().refine(oneRoom, ROOM_MESSAGE);

const target = z.object({ nc: z.number().min(10).max(80).optional(), dba: z.number().min(0).max(120).optional(), source: text }).strict()
  .refine((v) => v.nc !== undefined || v.dba !== undefined, { message: "Give an NC or a dBA target." });

const ductInput = z.object({
  title: text.optional(),
  path: path.optional().describe("One path on its own, for its attenuation. Use sources for a room level."),
  sources: z.array(z.object({
    name: text,
    power_db: bands.describe("Sound power level re 1 pW at 63 to 8000 Hz, from the manufacturer. Null where the manufacturer gives none."),
    source: text.describe("The manufacturer's document and the operating point it is for."),
    path: path.default([]),
    count: z.number().int().min(1).max(500).default(1).describe("How many of these the listener hears at the same distance."),
  }).strict()).min(1).max(50).optional(),
  room: room.optional(),
  target: target.optional(),
}).strict()
  .refine((v) => (v.path !== undefined) !== (v.sources !== undefined), { message: "Give path for attenuation alone, or sources with their own paths." })
  .refine((v) => v.room === undefined || v.sources !== undefined, { message: "A room level needs sources with the manufacturer's sound power." })
  .refine((v) => v.target === undefined || v.room !== undefined, { message: "A target needs a room to compare it in." });

const crosstalkInput = z.object({
  title: text.optional(),
  from: z.object({
    name: text,
    level_db: bands.describe("Sound pressure level in the source room at 63 to 8000 Hz."),
    source: text.describe("Where that level comes from (a speech level reference, a measurement)."),
    opening_ft2: positive.describe("Free area of the opening the sound leaves by."),
  }).strict(),
  path,
  to: z.object({ name: text, ...roomFields }).strict().refine(oneRoom, ROOM_MESSAGE),
  partition: z.object({
    area_ft2: positive, transmission_loss_db: losses, source: text,
    stc: z.number().min(0).max(120).optional().describe("The partition's tested STC, for the record. The calc uses the transmission loss."),
  }).strict().optional(),
  ceiling: z.object({ cac: z.number().min(0).max(100), source: text }).strict().optional().describe("The ceiling's tested CAC. Reported, not combined."),
  background_db: z.object({ level_db: bands, source: text }).strict().optional().describe("Sound already in the receiving room."),
}).strict();

export interface SoundPieceDetail {
  readonly kind: string;
  readonly label: string;
  readonly elementId?: string;
  readonly attenuationDb: BandValues;
  readonly atLeastDb: BandValues;
  readonly withheld: readonly string[];
  readonly notes: readonly string[];
  readonly source: readonly string[];
}
export interface SoundPathDetail {
  readonly pieces: readonly SoundPieceDetail[];
  /** dB, 63 to 8000 Hz; null where a piece is withheld. */
  readonly attenuationDb: BandValues;
  /** Minimum loss by band. Null when no lower bound is known. */
  readonly atLeastDb: BandValues;
}
export interface RoomSoundDetail extends NoiseRating {
  readonly roomConstantFt2: BandValues;
  readonly roomFactorDb: BandValues;
  readonly levelDb: BandValues;
  /** Upper level bound where every piece has a supported minimum loss. */
  readonly atMostDb: BandValues;
  readonly target: { readonly nc?: number; readonly dba?: number; readonly source: string; readonly verdict: TargetVerdict } | null;
}
export interface DuctAcousticsDetail {
  readonly bandsHz: readonly number[];
  readonly basis: string;
  readonly path: SoundPathDetail | null;
  readonly sources: readonly { readonly name: string; readonly source: string; readonly count: number; readonly powerDb: BandValues; readonly path: SoundPathDetail; readonly levelDb: BandValues; readonly atMostDb: BandValues }[];
  readonly room: RoomSoundDetail | null;
  readonly notCovered: readonly string[];
}
export interface RoomCrosstalkDetail {
  readonly bandsHz: readonly number[];
  readonly basis: string;
  readonly from: string;
  readonly to: string;
  readonly path: SoundPathDetail;
  readonly sourceLevelDb: BandValues;
  /** Through the openings and the plenum. */
  readonly openingLevelDb: BandValues;
  readonly partitionLevelDb: BandValues | null;
  readonly levelDb: BandValues;
  readonly atMostDb: BandValues;
  /** Source room level less receiving room level. */
  readonly levelDifferenceDb: BandValues;
  /** Lower bound on the level difference where all paths have an upper level bound. */
  readonly differenceAtLeastDb: BandValues;
  readonly speechDifferenceDb: number | null;
  readonly speechDifferenceAtLeastDb: number | null;
  readonly aboveBackgroundDb: BandValues | null;
  readonly notCovered: readonly string[];
}

const BASIS = "Engineering estimate from published tables. Not a measurement and not a rating.";
const ESTIMATE: CalcIssue = { severity: "info", message: BASIS, cite: [] };
const NOT_IN_PATH = [
  "Sound made by the air itself at elbows, dampers and grilles",
  "Sound breaking out through duct walls or in from the ceiling space",
  "Sound from equipment casings",
];

function clearOf(v: ClearInput) {
  return v.clear_diameter_in !== undefined ? { diameterIn: v.clear_diameter_in } : { widthIn: v.clear_width_in ?? 0, heightIn: v.clear_height_in ?? 0 };
}
const surfacesOf = (list: z.output<typeof surfaces>): SoundSurface[] =>
  list.map((s) => ({ name: s.name, areaFt2: s.area_ft2, absorption: absorptionBands(s.absorption) }));

function piecesOf(items: PathInput, model: ModelState | null): PathPiece[] {
  return items.map((item): PathPiece => {
    switch (item.kind) {
      case "duct": {
        const size = clearOf(item);
        return {
          kind: "duct", label: item.label ?? (item.liner_in > 0 ? "Lined duct" : "Duct"), size, lengthFt: item.length_ft, linerIn: item.liner_in,
          ...(item.velocity_fpm !== undefined ? { velocityFpm: item.velocity_fpm } : {}), ...(item.flex ? { flex: true } : {}), ...(item.wrapped ? { wrapped: true } : {}),
        };
      }
      case "elbow":
        return {
          kind: "elbow", label: item.label ?? (item.liner_in > 0 ? "Lined elbow" : "Elbow"), shape: item.shape, turnIn: item.turn_dimension_in,
          angleDeg: item.angle_deg, linerIn: item.liner_in, vanes: item.vanes,
          ...(item.duct_lined_both_sides !== undefined ? { ductLinedBothSides: item.duct_lined_both_sides } : {}),
          ...(item.velocity_fpm !== undefined ? { velocityFpm: item.velocity_fpm } : {}),
        };
      case "branch":
        return { kind: "branch", label: item.label ?? "Branch split", branchAreaIn2: item.branch_area_in2, totalAreaIn2: item.total_area_in2 };
      case "end_reflection":
        return {
          kind: "end_reflection", label: item.label ?? "End reflection", size: clearOf(item), mounting: item.mounting,
          ...(item.straight_before_ft !== undefined ? { straightFt: item.straight_before_ft } : {}), ...(item.linear_diffuser ? { linearDiffuser: true } : {}),
        };
      case "plenum":
        return {
          kind: "plenum", label: item.label ?? "Ceiling plenum", outletAreaFt2: (item.outlet_width_in * item.outlet_height_in) / 144,
          outletLongestIn: Math.max(item.outlet_width_in, item.outlet_height_in), distanceFt: item.distance_ft, angleDeg: item.angle_deg, surfaces: surfacesOf(item.surfaces),
        };
      case "data":
        return { kind: "data", label: item.label, insertionLossDb: item.insertion_loss_db, source: item.source };
      case "element": {
        const read = {
          elementId: item.element_id,
          ...(item.label !== undefined ? { label: item.label } : {}),
          ...(item.liner_in !== undefined ? { linerIn: item.liner_in } : {}),
          ...(item.turn_dimension_in !== undefined ? { turnIn: item.turn_dimension_in } : {}),
          ...(item.vanes !== undefined ? { vanes: item.vanes } : {}),
          ...(item.duct_lined_both_sides !== undefined ? { ductLinedBothSides: item.duct_lined_both_sides } : {}),
        };
        return model ? pieceFromModel(model, read) : { kind: "unread", label: item.label ?? item.element_id, elementId: item.element_id, why: "No model was given to read this element from." };
      }
    }
  });
}

const unknown = (v: BandValues): number[] => OCTAVE_BANDS_HZ.flatMap((_, b) => (bandAt(v, b) === null ? [b] : []));
const rounded = (v: BandValues): BandValues => eachBand((b) => round1OrNull(bandAt(v, b)));
const pathDetail = (p: PathResult): SoundPathDetail => ({
  pieces: p.pieces.map((r) => ({
    kind: r.kind, label: r.label, ...(r.elementId !== undefined ? { elementId: r.elementId } : {}),
    attenuationDb: rounded(r.db), atLeastDb: rounded(r.atLeast), withheld: r.withheld, notes: r.notes, source: r.cite.map((c) => c.text),
  })),
  attenuationDb: rounded(p.db),
  atLeastDb: rounded(p.atLeast),
});
const citesOf = (p: PathResult): Citation[] => [...new Map(p.pieces.flatMap((r) => r.cite).map((c) => [c.text, c])).values()];

function pathIssues(p: PathResult, owner?: string): CalcIssue[] {
  const out = p.pieces.flatMap((r): CalcIssue[] =>
    r.withheld.map((why) => ({ severity: "warning", message: `${owner ? `${owner}, ` : ""}${r.label}: ${why}`, cite: r.cite, ...(r.elementId !== undefined ? { elementIds: [r.elementId] } : {}) })),
  );
  if (p.flankingLimited.length > 0) {
    out.push({ severity: "info", message: `${owner ? `${owner}: ` : ""}${bandWords(p.flankingLimited)} held at 50 dB for a connected length of duct: sound along its walls limits what it gives.`, cite: [SOUND_CITES.flanking] });
  }
  if (p.pieces.some((r) => r.cite.includes(SOUND_CITES.lined) && r.db.some((v) => v !== null))) {
    out.push({ severity: "info", message: "Liner values are for a coated liner of 1.5 to 3 lb/ft³. The source says to take 10% off for critical rooms, and bars duct lining in US Department of Defense work without an exemption.", cite: [SOUND_CITES.lined] });
  }
  return out;
}

/** One issue per message, naming every element it is about. */
function once(issues: readonly CalcIssue[]): CalcIssue[] {
  const byMessage = new Map<string, CalcIssue>();
  for (const i of issues) {
    const had = byMessage.get(i.message);
    const elementIds = [...new Set([...(had?.elementIds ?? []), ...(i.elementIds ?? [])])];
    byMessage.set(i.message, { ...(had ?? i), ...(elementIds.length > 0 ? { elementIds } : {}) });
  }
  return [...byMessage.values()];
}

const bandValues = (key: string, name: string, values: BandValues, cite: readonly Citation[]): CalcValue[] =>
  OCTAVE_BANDS_HZ.map((hz, b) => ({ key: `${key}_${hz}`, label: `${name}, ${hz} Hz (dB)`, value: round1OrNull(bandAt(values, b)), unit: null, cite }));
const pieceSteps = (p: PathResult, prefix = ""): CalcStep[] =>
  p.pieces.map((r) => ({
    label: `${prefix}${r.label}`,
    detail: [`${rounded(r.db).map((v) => v ?? "–").join(" / ")} dB at 63 to 8000 Hz`, ...r.notes, ...r.withheld].join(". ").replace(/\.\./g, "."),
    cite: r.cite,
  }));

function roomOf(input: { distance_ft: number; surfaces?: z.output<typeof surfaces> | undefined; room_constant_ft2?: (number | null)[] | undefined }) {
  const constant: BandValues = input.room_constant_ft2 ?? roomConstant(surfacesOf(input.surfaces ?? []));
  const factors = roomFactors({ distanceFt: input.distance_ft, roomConstantFt2: constant });
  const measuredEnds = (input.surfaces ?? []).every((s) => s.absorption.length === BAND_COUNT && s.absorption[0] !== null && s.absorption[BAND_COUNT - 1] !== null);
  return { constant, factors, cite: [SOUND_CITES.room, ...(input.surfaces && !measuredEnds ? [SOUND_CITES.absorptionEnds] : [])] };
}

export const ductAcoustics = defineCalc({
  id: "mech.duct_acoustics", version: "1.0.0", domain: "mechanical",
  title: "Duct sound attenuation and room noise",
  summary: "Octave band attenuation (63 to 8000 Hz) of duct, lined duct, elbows, branches, end reflection and plenum along a path, read from the model or entered. With a manufacturer's sound power and a room it gives the room's sound pressure, NC and dBA. Withholds any band or piece with no published value. An engineering estimate, not a measurement or a rating.",
  codeFamily: null, needsModel: true, modelKinds: SOUND_MODEL_KINDS,
  input: ductInput,
  example: {
    title: "Lined return elbow",
    path: [
      { kind: "duct", label: "Riser", clear_width_in: 12, clear_height_in: 12, length_ft: 2, liner_in: 1, velocity_fpm: 400 },
      { kind: "elbow", label: "Return elbow", turn_dimension_in: 12, liner_in: 1 },
      { kind: "duct", label: "Horizontal leg", clear_width_in: 12, clear_height_in: 12, length_ft: 3, liner_in: 1, velocity_fpm: 400 },
    ],
  },
  run(input, ctx) {
    if (input.path) {
      const p = pathAttenuation(piecesOf(input.path, ctx.model), unitSystemOf(ctx.model));
      const detail: DuctAcousticsDetail = { bandsHz: OCTAVE_BANDS_HZ, basis: BASIS, path: pathDetail(p), sources: [], room: null, notCovered: NOT_IN_PATH };
      return { values: bandValues("attenuation", "Path attenuation", p.db, citesOf(p)), steps: pieceSteps(p), issues: once([ESTIMATE, ...pathIssues(p)]), detail };
    }
    const roomInput = input.room;
    const r = roomInput ? roomOf(roomInput) : null;
    const sources = (input.sources ?? []).map((s) => {
      const p = pathAttenuation(piecesOf(s.path, ctx.model), unitSystemOf(ctx.model));
      const levels = r ? levelsInRoom(s.power_db, p, r.factors.db, s.count) : null;
      return { s, p, levels };
    });
    const issues: CalcIssue[] = [ESTIMATE];
    const steps: CalcStep[] = [];
    for (const { s, p } of sources) {
      const missing = unknown(s.power_db);
      if (missing.length > 0) issues.push({ severity: "warning", message: `${s.name}: no sound power given at ${bandWords(missing)}, so the room level there is withheld.`, cite: [] });
      issues.push(...pathIssues(p, s.name));
      steps.push({ label: `${s.name} sound power`, detail: `${s.power_db.map((v) => v ?? "–").join(" / ")} dB re 1 pW. ${s.source}`, cite: [] }, ...pieceSteps(p, `${s.name}, `));
    }
    const heard = sources.flatMap((x) => x.levels ?? []);
    let roomDetail: RoomSoundDetail | null = null;
    const values: CalcValue[] = sources.flatMap(({ s, p }, i) => bandValues(`attenuation_${i + 1}`, `${s.name} path attenuation`, p.db, citesOf(p)));
    if (r && roomInput) {
      const total: Levels = addLevels(heard);
      const rating = rateNoise(total);
      const verdict = input.target ? againstTarget({ ...(input.target.nc !== undefined ? { nc: input.target.nc } : {}), ...(input.target.dba !== undefined ? { dba: input.target.dba } : {}) }, rating, total) : null;
      for (const why of r.factors.withheld) issues.push({ severity: "warning", message: `Room: ${why}`, cite: r.cite });
      steps.push({ label: "Room", detail: `Room constant ${rounded(r.constant).map((v) => (v === null ? "–" : Math.round(v))).join(" / ")} ft²; sound pressure less power ${rounded(r.factors.db).map((v) => v ?? "–").join(" / ")} dB at ${roomInput.distance_ft} ft`, cite: r.cite });
      values.push(
        ...bandValues("room_level", "Room sound pressure", total.db, r.cite),
        { key: "nc", label: "Room noise criterion", value: rating.nc, unit: null, cite: [SOUND_CITES.nc] },
        { key: "nc_text", label: "Room noise criterion, in words", value: rating.text, unit: null, cite: [SOUND_CITES.nc] },
        { key: "dba", label: "Room level, A-weighted (dBA)", value: round1OrNull(rating.dba), unit: null, cite: [SOUND_CITES.aWeighting] },
        { key: "dba_at_most", label: "Room level at most, A-weighted (dBA)", value: round1OrNull(rating.dbaAtMost), unit: null, cite: [SOUND_CITES.aWeighting] },
      );
      if (rating.nc === null) issues.push({ severity: "warning", message: `${rating.text}.`, cite: [SOUND_CITES.nc] });
      if (rating.dba === null) issues.push({ severity: "warning", message: `dBA withheld: it needs all eight bands.${rating.dbaAtMost !== null ? ` It is at most ${round1OrNull(rating.dbaAtMost)} dBA.` : ""}`, cite: [SOUND_CITES.aWeighting] });
      if (input.target && verdict) {
        const words = { met: "meets", over: "is over", not_proven: "is not shown to meet" } as const;
        const goal = [input.target.nc !== undefined ? `NC-${input.target.nc}` : null, input.target.dba !== undefined ? `${input.target.dba} dBA` : null].filter(Boolean).join(" and ");
        values.push({ key: "target", label: `Target ${goal} (${input.target.source})`, value: verdict, unit: null, cite: [] });
        issues.push({ severity: verdict === "met" ? "info" : "warning", message: `The estimate ${words[verdict]} the ${goal} target (${input.target.source}).`, cite: [] });
      }
      roomDetail = {
        ...rating, dba: round1OrNull(rating.dba), dbaAtMost: round1OrNull(rating.dbaAtMost),
        roomConstantFt2: rounded(r.constant), roomFactorDb: rounded(r.factors.db), levelDb: rounded(total.db), atMostDb: rounded(total.atMost),
        target: input.target && verdict ? { ...(input.target.nc !== undefined ? { nc: input.target.nc } : {}), ...(input.target.dba !== undefined ? { dba: input.target.dba } : {}), source: input.target.source, verdict } : null,
      };
    }
    const blank = eachBand(() => null);
    const detail: DuctAcousticsDetail = {
      bandsHz: OCTAVE_BANDS_HZ, basis: BASIS, path: null,
      sources: sources.map(({ s, p, levels }) => ({
        name: s.name, source: s.source, count: s.count, powerDb: s.power_db, path: pathDetail(p), levelDb: rounded(levels?.db ?? blank), atMostDb: rounded(levels?.atMost ?? blank),
      })),
      room: roomDetail, notCovered: [...NOT_IN_PATH, "Room criteria other than NC and dBA (RC, NCB)"],
    };
    return { values, steps, issues: once(issues), detail };
  },
});

export const roomCrosstalk = defineCalc({
  id: "mech.room_crosstalk", version: "1.0.0", domain: "mechanical",
  title: "Sound between rooms by return openings and plenum",
  summary: "Sound pressure passed from one room to another through a return opening, its duct and the ceiling plenum, per octave band, with the partition beside it when its transmission loss is given. Reports a level difference, never an STC: STC rates a partition and CAC rates a ceiling. An engineering estimate, not a measurement or a rating.",
  codeFamily: null, needsModel: true, modelKinds: SOUND_MODEL_KINDS,
  input: crosstalkInput,
  example: {
    title: "Office to office by return elbows",
    from: { name: "Office A", level_db: [null, 60, 62, 62, 58, 54, 50, null], source: "Speech level entered for this example", opening_ft2: 1 },
    path: [
      { kind: "duct", label: "Office A riser", clear_width_in: 12, clear_height_in: 12, length_ft: 2, liner_in: 1 },
      { kind: "elbow", label: "Office A elbow", turn_dimension_in: 12, liner_in: 1 },
      { kind: "duct", label: "Office A leg", clear_width_in: 12, clear_height_in: 12, length_ft: 3, liner_in: 1 },
    ],
    to: { name: "Office B", distance_ft: 5, room_constant_ft2: [150, 200, 250, 300, 300, 300, 300, 250] },
  },
  run(input, ctx) {
    const p = pathAttenuation(piecesOf(input.path, ctx.model), unitSystemOf(ctx.model));
    const r = roomOf(input.to);
    const opening = levelsInRoom(openingPower(input.from.level_db, input.from.opening_ft2), p, r.factors.db);
    const partition = input.partition ? throughArea(input.from.level_db, input.partition.area_ft2, input.partition.transmission_loss_db, r.constant) : null;
    const total = partition ? addLevels([opening, partition]) : opening;
    const less = (a: BandValues, b: BandValues): BandValues => eachBand((i) => {
      const x = bandAt(a, i);
      const y = bandAt(b, i);
      return x === null || y === null ? null : x - y;
    });
    const difference = less(input.from.level_db, total.db);
    const least = less(input.from.level_db, total.atMost);
    const speech = speechMean(difference);
    const speechLeast = speechMean(least);
    const above = input.background_db ? less(total.db, input.background_db.level_db) : null;
    const issues: CalcIssue[] = [ESTIMATE, ...pathIssues(p), ...r.factors.withheld.map((why): CalcIssue => ({ severity: "warning", message: `${input.to.name}: ${why}`, cite: r.cite }))];
    const missing = unknown(input.from.level_db);
    if (missing.length > 0) issues.push({ severity: "warning", message: `${input.from.name}: no level given at ${bandWords(missing)}, so the result there is withheld.`, cite: [] });
    if (!input.partition) issues.push({ severity: "warning", message: "Only the path through the openings is counted. Give the partition's transmission loss per band to add the wall beside it.", cite: [SOUND_CITES.roomToRoom] });
    else {
      const absent = unknown(input.partition.transmission_loss_db);
      if (absent.length) issues.push({ severity: "warning", message: `Partition transmission loss is missing at ${bandWords(absent)}. No level difference can be guaranteed there.`, cite: [SOUND_CITES.roomToRoom] });
    }
    if (input.ceiling) {
      issues.push({ severity: "warning", message: `The ceiling's CAC ${input.ceiling.cac} (${input.ceiling.source}) is recorded and not combined: CAC is one number for a ceiling and its plenum as tested, not a loss per band. Enter the ceiling's transmission loss as part of the partition, or as a data piece on its own path.`, cite: [] });
    }
    if (speech === null) issues.push({ severity: "warning", message: `The speech band difference is withheld: it needs 500 to 4000 Hz.${speechLeast !== null ? ` It is at least ${round1OrNull(speechLeast)} dB.` : ""}`, cite: [SOUND_CITES.speechBands] });
    if (speech !== null && speech > FLANKING_LIMIT_DB) {
      issues.push({ severity: "warning", message: `More than ${FLANKING_LIMIT_DB} dB by the paths counted here means they are not what carries sound between these rooms. The ceiling tile, the partition and the structure will carry more, so don't read this as the privacy between the rooms.`, cite: [SOUND_CITES.flanking] });
    }
    issues.push({ severity: "info", message: "This is a level difference between two rooms, not an STC. STC rates a partition, CAC rates a ceiling, insertion loss belongs to a duct piece, and NC describes background noise.", cite: [] });
    const cite = [...citesOf(p), ...r.cite, SOUND_CITES.roomToRoom];
    const values: CalcValue[] = [
      ...bandValues("attenuation", "Opening path attenuation", p.db, citesOf(p)),
      ...bandValues("received_level", `${input.to.name} sound pressure`, total.db, cite),
      ...bandValues("level_difference", "Level difference between the rooms", difference, cite),
      { key: "speech_difference", label: "Level difference by the paths counted, mean of 500 to 4000 Hz (dB)", value: round1OrNull(speech), unit: null, cite: [SOUND_CITES.speechBands] },
      { key: "speech_difference_at_least", label: "Level difference at least, mean of 500 to 4000 Hz (dB)", value: round1OrNull(speechLeast), unit: null, cite: [SOUND_CITES.speechBands] },
      ...(above ? bandValues("above_background", `Above the background in ${input.to.name}`, above, []) : []),
    ];
    const steps: CalcStep[] = [
      { label: `${input.from.name} level`, detail: `${input.from.level_db.map((v) => v ?? "–").join(" / ")} dB. ${input.from.source}. Opening ${input.from.opening_ft2} ft²`, cite: [SOUND_CITES.roomToRoom] },
      ...pieceSteps(p),
      { label: input.to.name, detail: `Sound pressure less power ${rounded(r.factors.db).map((v) => v ?? "–").join(" / ")} dB at ${input.to.distance_ft} ft`, cite: r.cite },
      ...(input.partition ? [{ label: "Partition", detail: `${input.partition.area_ft2} ft², ${input.partition.stc !== undefined ? `STC ${input.partition.stc}, ` : ""}${input.partition.source}`, cite: [SOUND_CITES.roomToRoom] }] : []),
    ];
    const detail: RoomCrosstalkDetail = {
      bandsHz: OCTAVE_BANDS_HZ, basis: BASIS, from: input.from.name, to: input.to.name, path: pathDetail(p),
      sourceLevelDb: input.from.level_db, openingLevelDb: rounded(opening.db), partitionLevelDb: partition ? rounded(partition.db) : null,
      levelDb: rounded(total.db), atMostDb: rounded(total.atMost), levelDifferenceDb: rounded(difference), differenceAtLeastDb: rounded(least),
      speechDifferenceDb: round1OrNull(speech), speechDifferenceAtLeastDb: round1OrNull(speechLeast), aboveBackgroundDb: above ? rounded(above) : null,
      notCovered: [...NOT_IN_PATH, "Sound through the ceiling tiles into the plenum (a CAC rating is recorded, not combined)", "Speech intelligibility or privacy scores"],
    };
    return { values, steps, issues: once(issues), detail };
  },
});

export const DUCT_ACOUSTIC_CALCS = [ductAcoustics, roomCrosstalk] as const;
