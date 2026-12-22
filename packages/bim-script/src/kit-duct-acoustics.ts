import { measureIn, type Measure, type UnitCode } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";

/**
 * `mechanical.ductAcoustics` and `mechanical.roomCrosstalk`: the Mechanical
 * add-on's duct sound calcs (`mech.duct_acoustics`, `mech.room_crosstalk`)
 * with lengths and areas as measures and bands by their frequency. The method,
 * the published tables and every reason a value is withheld are the add-on's.
 */

const BANDS = [63, 125, 250, 500, 1000, 2000, 4000, 8000] as const;
export type OctaveBandHz = (typeof BANDS)[number];
/** Decibels by band. Leave a band out where the source gives none: it is withheld, never guessed. */
export type OctaveBandLevels = { readonly [Hz in OctaveBandHz]?: number | null };
/** Absorption by band, or six values from 125 to 4000 Hz as `acoustics.takeoff` reports them, or eight from 63 to 8000 Hz. */
export type SoundAbsorption = OctaveBandLevels | readonly (number | null)[];
/** 63 to 8000 Hz in order. Null: withheld, and `issues` says why. */
export type OctaveBandValues = readonly (number | null)[];

export interface SoundSurfaceSpec {
  readonly name: string;
  readonly area: Measure;
  readonly absorption: SoundAbsorption;
  /** Where the absorption values come from. */
  readonly source: string;
}
export type ClearDuctSize = { readonly clearWidth: Measure; readonly clearHeight: Measure } | { readonly clearDiameter: Measure };
/** One piece of a sound path, in the order the sound meets them. */
export type SoundPathPiece =
  | ({ readonly kind: "duct"; readonly label?: string; readonly length: Measure; readonly liner?: Measure; readonly velocity?: Measure; readonly flex?: boolean; readonly wrapped?: boolean } & ClearDuctSize)
  | { readonly kind: "elbow"; readonly label?: string; readonly shape?: "rect" | "round"; readonly turnDimension: Measure; readonly angleDeg?: number; readonly liner?: Measure; readonly vanes?: boolean; readonly ductLinedBothSides?: boolean; readonly velocity?: Measure }
  | { readonly kind: "branch"; readonly label?: string; readonly branchArea: Measure; readonly totalArea: Measure }
  | ({ readonly kind: "end_reflection"; readonly label?: string; readonly mounting: "acoustic_ceiling" | "hard_surface"; readonly straightBefore?: Measure; readonly linearDiffuser?: boolean } & ClearDuctSize)
  | { readonly kind: "plenum"; readonly label?: string; readonly outletWidth: Measure; readonly outletHeight: Measure; readonly distance: Measure; readonly angleDeg: number; readonly surfaces: readonly SoundSurfaceSpec[] }
  | { readonly kind: "data"; readonly label: string; readonly insertionLoss: OctaveBandLevels; readonly source: string }
  | { readonly kind: "element"; readonly elementId: string; readonly label?: string; readonly liner?: Measure; readonly turnDimension?: Measure; readonly vanes?: boolean; readonly ductLinedBothSides?: boolean };

export type SoundRoomSpec =
  | { readonly distance: Measure; readonly surfaces: readonly SoundSurfaceSpec[] }
  | { readonly distance: Measure; readonly roomConstantFt2: OctaveBandLevels };

export interface DuctAcousticsSpec {
  readonly title?: string;
  /** One path on its own, for its attenuation. */
  readonly path?: readonly SoundPathPiece[];
  /** Sound sources with the manufacturer's sound power and the path each takes to the room. */
  readonly sources?: readonly {
    readonly name: string;
    readonly power: OctaveBandLevels;
    /** The manufacturer's document and the operating point it is for. */
    readonly source: string;
    readonly path?: readonly SoundPathPiece[];
    readonly count?: number;
  }[];
  readonly room?: SoundRoomSpec;
  readonly target?: { readonly nc?: number; readonly dba?: number; readonly source: string };
}
export interface SoundIssue {
  readonly severity: string;
  readonly message: string;
}
export interface SoundPathResult {
  readonly pieces: readonly { readonly kind: string; readonly label: string; readonly elementId?: string; readonly attenuationDb: OctaveBandValues; readonly atLeastDb: OctaveBandValues; readonly withheld: readonly string[]; readonly notes: readonly string[]; readonly source: readonly string[] }[];
  readonly attenuationDb: OctaveBandValues;
  /** Minimum loss by band. Null when no lower bound is known. */
  readonly atLeastDb: OctaveBandValues;
}
export interface DuctAcousticsResult {
  readonly bandsHz: readonly OctaveBandHz[];
  readonly basis: string;
  readonly path: SoundPathResult | null;
  readonly sources: readonly { readonly name: string; readonly source: string; readonly count: number; readonly powerDb: OctaveBandValues; readonly path: SoundPathResult; readonly levelDb: OctaveBandValues; readonly atMostDb: OctaveBandValues }[];
  readonly room: {
    readonly roomConstantFt2: OctaveBandValues;
    readonly roomFactorDb: OctaveBandValues;
    readonly levelDb: OctaveBandValues;
    readonly atMostDb: OctaveBandValues;
    readonly nc: number | null;
    readonly ncAtLeast: number | null;
    readonly ncAtMost: number | null;
    readonly governingHz: number | null;
    readonly dba: number | null;
    readonly dbaAtMost: number | null;
    /** The rating in words, with the bands that are missing. */
    readonly text: string;
    readonly target: { readonly nc?: number; readonly dba?: number; readonly source: string; readonly verdict: "met" | "over" | "not_proven" } | null;
  } | null;
  readonly notCovered: readonly string[];
  readonly issues: readonly SoundIssue[];
  /** The published tables and equations behind the numbers. */
  readonly citations: readonly string[];
}

export interface RoomCrosstalkSpec {
  readonly title?: string;
  readonly from: { readonly name: string; readonly level: OctaveBandLevels; readonly source: string; readonly opening: Measure };
  readonly path: readonly SoundPathPiece[];
  readonly to: { readonly name: string } & SoundRoomSpec;
  /** The wall beside the path: its transmission loss per band is used, its STC is only recorded. */
  readonly partition?: { readonly area: Measure; readonly transmissionLoss: OctaveBandLevels; readonly source: string; readonly stc?: number };
  /** The ceiling's tested CAC: recorded, not combined. */
  readonly ceiling?: { readonly cac: number; readonly source: string };
  readonly background?: { readonly level: OctaveBandLevels; readonly source: string };
}
export interface RoomCrosstalkResult {
  readonly bandsHz: readonly OctaveBandHz[];
  readonly basis: string;
  readonly from: string;
  readonly to: string;
  readonly path: SoundPathResult;
  readonly sourceLevelDb: OctaveBandValues;
  readonly openingLevelDb: OctaveBandValues;
  readonly partitionLevelDb: OctaveBandValues | null;
  readonly levelDb: OctaveBandValues;
  readonly atMostDb: OctaveBandValues;
  /** Source room less receiving room. A level difference, never an STC. */
  readonly levelDifferenceDb: OctaveBandValues;
  readonly differenceAtLeastDb: OctaveBandValues;
  /** Mean of 500 to 4000 Hz. */
  readonly speechDifferenceDb: number | null;
  readonly speechDifferenceAtLeastDb: number | null;
  readonly aboveBackgroundDb: OctaveBandValues | null;
  readonly notCovered: readonly string[];
  readonly issues: readonly SoundIssue[];
  readonly citations: readonly string[];
}

function amount(m: Measure, kind: Measure["kind"], unit: UnitCode, what: string): number {
  if (typeof m !== "object" || m === null || m.kind !== kind) throw new ScriptRunError(`${what} is a measure of ${kind}, e.g. ${kind === "length" ? "units.in(12)" : `units.of("${kind}", 1, "${unit}")`}.`);
  return measureIn(m, unit);
}
const inches = (m: Measure, what: string) => amount(m, "length", "in", what);
const feet = (m: Measure, what: string) => amount(m, "length", "ft", what);

function levels(v: OctaveBandLevels, what: string): (number | null)[] {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new ScriptRunError(`${what} is decibels by band, e.g. { 63: 60, 125: 58, 250: 55 }.`);
  const other = Object.keys(v).filter((k) => !BANDS.some((b) => String(b) === k));
  if (other.length > 0) throw new ScriptRunError(`${what} has ${other.join(", ")}; the octave bands are ${BANDS.join(", ")} Hz.`);
  return BANDS.map((b) => v[b] ?? null);
}
const isList = (v: SoundAbsorption): v is readonly (number | null)[] => Array.isArray(v);

const surfaces = (list: readonly SoundSurfaceSpec[]) =>
  list.map((s) => ({ name: s.name, area_ft2: amount(s.area, "area", "ft2", `${s.name} area`), absorption: isList(s.absorption) ? s.absorption : levels(s.absorption, `${s.name} absorption`), source: s.source }));

function size(p: ClearDuctSize, what: string) {
  return "clearDiameter" in p
    ? { clear_diameter_in: inches(p.clearDiameter, `${what} clearDiameter`) }
    : { clear_width_in: inches(p.clearWidth, `${what} clearWidth`), clear_height_in: inches(p.clearHeight, `${what} clearHeight`) };
}

function piece(p: SoundPathPiece, index: number): Record<string, unknown> {
  const what = p.label ?? `Path piece ${index + 1}`;
  const label = p.label !== undefined ? { label: p.label } : {};
  const liner = "liner" in p && p.liner !== undefined ? { liner_in: inches(p.liner, `${what} liner`) } : {};
  const velocity = "velocity" in p && p.velocity !== undefined ? { velocity_fpm: amount(p.velocity, "velocity", "ft/min", `${what} velocity`) } : {};
  switch (p.kind) {
    case "duct":
      return { kind: p.kind, ...label, ...size(p, what), length_ft: feet(p.length, `${what} length`), ...liner, ...velocity, ...(p.flex !== undefined ? { flex: p.flex } : {}), ...(p.wrapped !== undefined ? { wrapped: p.wrapped } : {}) };
    case "elbow":
      return {
        kind: p.kind, ...label, turn_dimension_in: inches(p.turnDimension, `${what} turnDimension`), ...liner, ...velocity,
        ...(p.shape !== undefined ? { shape: p.shape } : {}), ...(p.angleDeg !== undefined ? { angle_deg: p.angleDeg } : {}), ...(p.vanes !== undefined ? { vanes: p.vanes } : {}),
        ...(p.ductLinedBothSides !== undefined ? { duct_lined_both_sides: p.ductLinedBothSides } : {}),
      };
    case "branch":
      return { kind: p.kind, ...label, branch_area_in2: amount(p.branchArea, "area", "in2", `${what} branchArea`), total_area_in2: amount(p.totalArea, "area", "in2", `${what} totalArea`) };
    case "end_reflection":
      return { kind: p.kind, ...label, ...size(p, what), mounting: p.mounting, ...(p.straightBefore !== undefined ? { straight_before_ft: feet(p.straightBefore, `${what} straightBefore`) } : {}), ...(p.linearDiffuser !== undefined ? { linear_diffuser: p.linearDiffuser } : {}) };
    case "plenum":
      return { kind: p.kind, ...label, outlet_width_in: inches(p.outletWidth, `${what} outletWidth`), outlet_height_in: inches(p.outletHeight, `${what} outletHeight`), distance_ft: feet(p.distance, `${what} distance`), angle_deg: p.angleDeg, surfaces: surfaces(p.surfaces) };
    case "data":
      return { kind: p.kind, label: p.label, insertion_loss_db: levels(p.insertionLoss, `${what} insertionLoss`), source: p.source };
    case "element":
      return {
        kind: p.kind, element_id: p.elementId, ...label, ...liner, ...(p.turnDimension !== undefined ? { turn_dimension_in: inches(p.turnDimension, `${what} turnDimension`) } : {}),
        ...(p.vanes !== undefined ? { vanes: p.vanes } : {}), ...(p.ductLinedBothSides !== undefined ? { duct_lined_both_sides: p.ductLinedBothSides } : {}),
      };
    default:
      throw new ScriptRunError(`${what}: kind is one of duct, elbow, branch, end_reflection, plenum, data or element.`);
  }
}

const room = (r: SoundRoomSpec, what: string) => ({
  distance_ft: feet(r.distance, `${what} distance`),
  ...("surfaces" in r ? { surfaces: surfaces(r.surfaces) } : { room_constant_ft2: levels(r.roomConstantFt2, `${what} roomConstantFt2`) }),
});

/** The calc's detail with its issues and citations. The shape is the add-on's, held by its own tests and the kit's. */
function answer<R>(ctx: ScriptContext, calc: string, name: string, inputs: Record<string, unknown>): R {
  const res = ctx.calc({ calc, inputs });
  if (!res.ok) throw new ScriptRunError(`${name}: ${res.reason}`);
  return {
    ...(res.run.detail as object),
    issues: res.run.issues.map((i) => ({ severity: i.severity, message: i.message })),
    citations: res.run.citations.map((c) => c.text),
  } as R;
}

export function ductAcoustics(ctx: ScriptContext, spec: DuctAcousticsSpec): DuctAcousticsResult {
  return answer(ctx, "mech.duct_acoustics", "mechanical.ductAcoustics", {
    ...(spec.title !== undefined ? { title: spec.title } : {}),
    ...(spec.path ? { path: spec.path.map(piece) } : {}),
    ...(spec.sources
      ? { sources: spec.sources.map((s) => ({ name: s.name, power_db: levels(s.power, `${s.name} power`), source: s.source, path: (s.path ?? []).map(piece), ...(s.count !== undefined ? { count: s.count } : {}) })) }
      : {}),
    ...(spec.room ? { room: room(spec.room, "room") } : {}),
    ...(spec.target ? { target: spec.target } : {}),
  });
}

export function roomCrosstalk(ctx: ScriptContext, spec: RoomCrosstalkSpec): RoomCrosstalkResult {
  return answer(ctx, "mech.room_crosstalk", "mechanical.roomCrosstalk", {
    ...(spec.title !== undefined ? { title: spec.title } : {}),
    from: { name: spec.from.name, level_db: levels(spec.from.level, `${spec.from.name} level`), source: spec.from.source, opening_ft2: amount(spec.from.opening, "area", "ft2", `${spec.from.name} opening`) },
    path: spec.path.map(piece),
    to: { name: spec.to.name, ...room(spec.to, spec.to.name) },
    ...(spec.partition
      ? { partition: { area_ft2: amount(spec.partition.area, "area", "ft2", "partition area"), transmission_loss_db: levels(spec.partition.transmissionLoss, "partition transmissionLoss"), source: spec.partition.source, ...(spec.partition.stc !== undefined ? { stc: spec.partition.stc } : {}) } }
      : {}),
    ...(spec.ceiling ? { ceiling: spec.ceiling } : {}),
    ...(spec.background ? { background_db: { level_db: levels(spec.background.level, "background level"), source: spec.background.source } } : {}),
  });
}
