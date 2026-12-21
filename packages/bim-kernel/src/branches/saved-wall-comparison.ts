import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import { canonicalJson } from "../canonical";
import { wallLength } from "../model";
import { SITE_ID, SITE_LINEAR_UNITS, siteMapConversion, type SiteLinearUnit } from "../site";
import type { BimElement, Vec2 } from "../types";
import type { SavedVersion } from "./types";
import { ELEMENT_ID_MAX_LENGTH } from "../ids";

export interface SavedWallComparisonSpec {
  readonly modelId: string;
  readonly referenceVersionId: string;
  readonly observedVersionId: string;
  readonly wallIds: readonly string[];
  /** A caller's reporting threshold, not a design or acceptance tolerance. */
  readonly tolerance: Measure;
}

interface EvidenceBase {
  readonly format: "mutinybim.saved-wall-comparison";
  readonly formatVersion: 1;
  readonly modelId: string;
  readonly referenceVersionId: string;
  readonly observedVersionId: string;
}

export type SavedWallComparisonUnavailable = EvidenceBase & {
  readonly status: "not_checked";
  readonly code: "scope" | "tolerance" | "connection" | "registration" | "history" | "basis_incomplete" | "basis_mismatch";
  readonly reason: string;
};

type Point = { readonly x: Measure; readonly y: Measure };
type VersionEvidence = Pick<SavedVersion, "versionId" | "name" | "revision" | "savedAt">;

interface RegisteredBasis {
  readonly crsCode: string;
  readonly horizontalDatum: string;
  readonly verticalDatum: string;
  readonly projectedUnit: SiteLinearUnit;
  readonly nativeGridScaleFactor: Measure;
  readonly northAngle: Measure;
  readonly sharedOrigin: { readonly easting: Measure; readonly northing: Measure; readonly elevation: Measure };
}

type WallSide =
  | { readonly state: "present"; readonly recordVersion: number; readonly start: Point; readonly end: Point; readonly centrelineLength: Measure }
  | { readonly state: "absent" }
  | { readonly state: "unread"; readonly reason: "not_returned" | "missing_geometry" | "invalid_record_version" }
  | { readonly state: "ambiguous"; readonly reason: "record_id_mismatch" }
  | { readonly state: "unsupported"; readonly kind: string };

type RowBase = { readonly id: string; readonly reference: WallSide; readonly observed: WallSide };

export type SavedWallComparisonRow = RowBase & (
  | {
      readonly status: "matched";
      readonly geometry: "within_tolerance" | "outside_tolerance";
      readonly delta: { readonly centrelineLength: Measure; readonly startDisplacement: Measure; readonly endDisplacement: Measure };
    }
  | { readonly status: "reference_only" | "observed_only" | "absent_both" | "unread" | "unsupported" }
  | { readonly status: "ambiguous"; readonly reason: "record_id_mismatch" | "kind_changed" | "record_continuity_unknown" }
);

export type SavedWallComparison = SavedWallComparisonUnavailable | (EvidenceBase & {
  readonly status: "compared";
  readonly scope: "supplied_native_wall_plan_centrelines";
  readonly reference: VersionEvidence;
  readonly observed: VersionEvidence;
  readonly basis: RegisteredBasis;
  readonly tolerance: Measure;
  readonly outsideTolerance: number;
  readonly rows: readonly SavedWallComparisonRow[];
});

export interface SavedWallEvidenceSnapshot {
  readonly version: SavedVersion;
  readonly elements: Readonly<Record<string, BimElement | null>>;
}

const MAX_WALLS = 48;
const length = (mm: number): Measure => measure("length", mm, "mm");
const xy = (point: Vec2): Point => ({ x: length(point.x), y: length(point.y) });
const hasText = (value: string | undefined): value is string => typeof value === "string" && value.trim().length > 0;
const versionEvidence = ({ versionId, name, revision, savedAt }: SavedVersion): VersionEvidence => ({ versionId, name, revision, savedAt });

function evidenceBase(spec: SavedWallComparisonSpec): EvidenceBase {
  return { format: "mutinybim.saved-wall-comparison", formatVersion: 1,
    modelId: spec.modelId, referenceVersionId: spec.referenceVersionId, observedVersionId: spec.observedVersionId };
}

export function savedWallComparisonUnavailable(spec: SavedWallComparisonSpec, code: SavedWallComparisonUnavailable["code"], reason: string): SavedWallComparisonUnavailable {
  return { ...evidenceBase(spec), status: "not_checked", code, reason };
}

/** Validate the bounded read before asking a server for any historical records. */
export function savedWallComparisonInputProblem(spec: SavedWallComparisonSpec): SavedWallComparisonUnavailable | null {
  if (!hasText(spec.modelId) || !hasText(spec.referenceVersionId) || !hasText(spec.observedVersionId) || spec.referenceVersionId === spec.observedVersionId) {
    return savedWallComparisonUnavailable(spec, "scope", "Choose two different named saved versions of one exact model.");
  }
  if (spec.wallIds.length < 1 || spec.wallIds.length > MAX_WALLS || spec.wallIds.some((id) => !hasText(id) || id.length > ELEMENT_ID_MAX_LENGTH)) {
    return savedWallComparisonUnavailable(spec, "scope", `Name 1 to ${MAX_WALLS} native wall IDs to compare.`);
  }
  if (spec.tolerance?.kind !== "length" || !Number.isFinite(spec.tolerance.value) || spec.tolerance.value < 0 ||
    !Number.isFinite(measureIn(spec.tolerance, "mm"))) {
    return savedWallComparisonUnavailable(spec, "tolerance", "Supply a finite, non-negative length as the reporting tolerance.");
  }
  return null;
}

function sharedBasis(elements: SavedWallEvidenceSnapshot["elements"]): RegisteredBasis | null {
  const site = Object.hasOwn(elements, SITE_ID) ? elements[SITE_ID] : undefined;
  if (site?.kind !== "site" || site.id !== SITE_ID) return null;
  const { crs } = site;
  if (!hasText(crs?.crsCode) || !hasText(crs.horizontalDatum) || !hasText(crs.verticalDatum) ||
    !crs.linearUnit || !SITE_LINEAR_UNITS.includes(crs.linearUnit) ||
    ![site.basePoint?.x, site.basePoint?.y, site.basePoint?.z, site.basePointShared?.eastWest,
      site.basePointShared?.northSouth, site.basePointShared?.elevation, site.trueNorthDeg].every(Number.isFinite)) return null;
  const map = siteMapConversion(site);
  if (!Object.values(map).every(Number.isFinite) || !(map.scale > 0)) return null;
  return { crsCode: crs.crsCode, horizontalDatum: crs.horizontalDatum, verticalDatum: crs.verticalDatum, projectedUnit: crs.linearUnit,
    nativeGridScaleFactor: measure("ratio", map.scale, "1"), northAngle: measure("angle", site.trueNorthDeg, "deg"), sharedOrigin: {
      easting: measure("length", map.eastings, "m"), northing: measure("length", map.northings, "m"), elevation: measure("length", map.orthogonalHeight, "m"),
    } };
}

interface WallRead { readonly side: WallSide; readonly raw?: { readonly start: Vec2; readonly end: Vec2; readonly lengthMm: number } }

function readWall(id: string, elements: SavedWallEvidenceSnapshot["elements"]): WallRead {
  if (!Object.hasOwn(elements, id)) return { side: { state: "unread", reason: "not_returned" } };
  const record = elements[id];
  if (record === null) return { side: { state: "absent" } };
  if (!record) return { side: { state: "unread", reason: "not_returned" } };
  if (record.id !== id) return { side: { state: "ambiguous", reason: "record_id_mismatch" } };
  if (record.kind !== "wall") return { side: { state: "unsupported", kind: record.kind } };
  if (!Number.isSafeInteger(record.version) || record.version < 0) return { side: { state: "unread", reason: "invalid_record_version" } };
  if (![record.start?.x, record.start?.y, record.end?.x, record.end?.y].every(Number.isFinite)) return { side: { state: "unread", reason: "missing_geometry" } };
  const mm = wallLength(record);
  if (!(mm > 0) || !Number.isFinite(mm)) return { side: { state: "unread", reason: "missing_geometry" } };
  return { side: { state: "present", recordVersion: record.version, start: xy(record.start), end: xy(record.end), centrelineLength: length(mm) },
    raw: { start: record.start, end: record.end, lengthMm: mm } };
}

function distanceMm(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function comparisonRow(id: string, a: WallRead, b: WallRead, toleranceMm: number, referenceIsOlder: boolean): SavedWallComparisonRow {
  const reference = a.side, observed = b.side;
  const base = { id, reference, observed };
  if (reference.state === "ambiguous" || observed.state === "ambiguous") return { ...base, status: "ambiguous", reason: "record_id_mismatch" };
  if (reference.state === "unread" || observed.state === "unread") return { ...base, status: "unread" };
  if ((reference.state === "unsupported" && observed.state === "present") || (observed.state === "unsupported" && reference.state === "present") ||
    (reference.state === "unsupported" && observed.state === "unsupported" && reference.kind !== observed.kind)) return { ...base, status: "ambiguous", reason: "kind_changed" };
  if (reference.state === "unsupported" || observed.state === "unsupported") return { ...base, status: "unsupported" };
  if (reference.state === "absent") return { ...base, status: observed.state === "absent" ? "absent_both" : "observed_only" };
  if (observed.state === "absent") return { ...base, status: "reference_only" };
  if (!a.raw || !b.raw) return { ...base, status: "unread" };
  const delta = b.raw.lengthMm - a.raw.lengthMm;
  const start = distanceMm(a.raw.start, b.raw.start);
  const end = distanceMm(a.raw.end, b.raw.end);
  if (![delta, start, end].every(Number.isFinite)) return { ...base, status: "unread" };
  const oldVersion = referenceIsOlder ? reference.recordVersion : observed.recordVersion;
  const newVersion = referenceIsOlder ? observed.recordVersion : reference.recordVersion;
  if (newVersion < oldVersion || (newVersion === oldVersion && (delta !== 0 || start !== 0 || end !== 0))) {
    return { ...base, status: "ambiguous", reason: "record_continuity_unknown" };
  }
  return { ...base, status: "matched",
    geometry: Math.max(Math.abs(delta), start, end) > toleranceMm ? "outside_tolerance" : "within_tolerance",
    delta: { centrelineLength: length(delta), startDisplacement: length(start), endDisplacement: length(end) } };
}

/** Compare evidence read by the caller at two previously resolved, named, exact model revisions. */
export function compareSavedWallRecords(spec: SavedWallComparisonSpec, reference: SavedWallEvidenceSnapshot, observed: SavedWallEvidenceSnapshot): SavedWallComparison {
  const problem = savedWallComparisonInputProblem(spec);
  if (problem) return problem;
  if (reference.version.modelId !== spec.modelId || observed.version.modelId !== spec.modelId ||
    reference.version.versionId !== spec.referenceVersionId || observed.version.versionId !== spec.observedVersionId ||
    ![reference.version.revision, observed.version.revision].every((r) => Number.isSafeInteger(r) && r >= 0) ||
    reference.version.revision === observed.version.revision) {
    return savedWallComparisonUnavailable(spec, "registration", "Both selected names must identify different saved revisions of this exact model.");
  }
  const basis = sharedBasis(reference.elements), afterBasis = sharedBasis(observed.elements);
  if (!basis || !afterBasis) return savedWallComparisonUnavailable(spec, "basis_incomplete", "Both saved sites need a named projected CRS, horizontal and vertical datums, units and a readable map conversion.");
  if (canonicalJson(basis) !== canonicalJson(afterBasis)) return savedWallComparisonUnavailable(spec, "basis_mismatch", "The saved site bases do not match. Compare them only after their shared coordinates are established.");
  const toleranceMm = measureIn(spec.tolerance, "mm");
  const rows = [...new Set(spec.wallIds)].sort().map((id) => comparisonRow(
    id, readWall(id, reference.elements), readWall(id, observed.elements), toleranceMm, reference.version.revision < observed.version.revision,
  ));
  return { ...evidenceBase(spec), status: "compared", scope: "supplied_native_wall_plan_centrelines",
    reference: versionEvidence(reference.version), observed: versionEvidence(observed.version), basis, tolerance: spec.tolerance,
    outsideTolerance: rows.filter((r) => r.status === "matched" && r.geometry === "outside_tolerance").length, rows };
}
