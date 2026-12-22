// SPDX-License-Identifier: Apache-2.0
import { isReadonlyArray } from "../is-readonly-array";
import { canonicalize, sha256HexOf } from "../authorship/canonical";
import { clipSegmentToPolygon, pointInPolygon, signedPolygonArea } from "../drawing/polygon-clip";
import { partFootprint } from "../parts";
import { portInfoIn } from "../routing/levels-across";
import { outlineProblem, spaceLabel } from "../spaces/space-geometry";
import { partBaseMm, partClearances, partFloorMm } from "../spatial";
import { placeClearance, type PlacedClearance } from "../part-model/clearance";
import type { BimElement, ModelState, PartInstance, Vec2 } from "../types";

export interface TechnicalRoomFitSpec {
  readonly equipmentId: string;
  /** One or more existing plan, sheet or calibrated drawing records shared by both variants. */
  readonly drawingBasisIds: readonly string[];
  readonly inletIds: readonly string[];
  /** Requested native clearance ids. An empty list means no stated service envelope, not unrestricted fit. */
  readonly clearanceIds: readonly string[];
  readonly variants: readonly { readonly name: string; readonly regionId: string }[];
}

type FitStatus = "inside_plan" | "crosses_plan" | "unmeasurable";
type EnvelopeCheck = { readonly status: FitStatus; readonly reason?: string };
const EPS_MM = 0.001;
const named = (value: string) => typeof value === "string" && value.trim().length > 0;
const live = (row: BimElement | undefined) => row !== undefined && !("deleted" in row && row.deleted);
const readable = (p: Vec2) => Number.isFinite(p.x) && Number.isFinite(p.y);
const areaOk = (poly: readonly Vec2[]) => poly.length >= 3 && poly.every(readable) && Math.abs(signedPolygonArea(poly)) > 1e-6;
const goodKeys = (keys: readonly string[], min: number, max: number) => isReadonlyArray(keys) && keys.length >= min && keys.length <= max &&
  keys.every(named) && new Set(keys).size === keys.length;

function inside(outline: readonly Vec2[], envelope: readonly Vec2[]): boolean {
  return envelope.every((point, i) => {
    const next = envelope[(i + 1) % envelope.length]!;
    if (!pointInPolygon(point, outline, EPS_MM)) return false;
    const measured = clipSegmentToPolygon(point, next, outline).reduce((sum, [a, b]) => sum + Math.hypot(b.x - a.x, b.y - a.y), 0);
    return Math.hypot(next.x - point.x, next.y - point.y) - measured <= EPS_MM;
  });
}

function checkEnvelope(outline: readonly Vec2[] | null, envelope: readonly Vec2[] | null, missing: string): EnvelopeCheck {
  if (!outline) return { status: "unmeasurable", reason: "There is no readable closed plan region on the equipment's level." };
  if (!envelope || !areaOk(envelope)) return { status: "unmeasurable", reason: missing };
  return { status: inside(outline, envelope) ? "inside_plan" : "crosses_plan" };
}

/** Use the proven enclosure for an uncertified sweep; tested-state bounds alone cannot establish fit. */
function fitClearance(model: ModelState, native: PlacedClearance, equipment: PartInstance) {
  if (!native.uncertified) {
    return { envelope: native.corners, heightBandMm: { bottom: native.bottomMm, top: native.topMm }, missing: null };
  }
  if (!native.reach) {
    return { envelope: null, heightBandMm: null, missing: "The full travel is not measurable because it has no proven reach." };
  }
  const provenReach = placeClearance({ ...native, ...native.reach }, equipment, partBaseMm(model, equipment), partFloorMm(model, equipment));
  return {
    envelope: provenReach.corners,
    heightBandMm: { bottom: provenReach.bottomMm, top: provenReach.topMm },
    missing: null,
  };
}

/** Compare two native regions in one unaltered model. No calculation of code clearance, fabrication fit or approval. */
export function technicalRoomFitSchedule(model: ModelState, spec: TechnicalRoomFitSpec) {
  if (!goodKeys(spec.drawingBasisIds, 1, 16) || !goodKeys(spec.inletIds, 1, 32) || !goodKeys(spec.clearanceIds, 0, 64) ||
      !isReadonlyArray(spec.variants) || spec.variants.length !== 2 ||
      !goodKeys(spec.variants.map((row) => row.name.trim().toLowerCase()), 2, 2) ||
      !goodKeys(spec.variants.map((row) => row.regionId), 2, 2)) throw new Error("Name two distinct native plan regions and variants, the shared drawing basis, and the equipment inlets and clearances to check.");

  const drawingBasis = spec.drawingBasisIds.map((id) => {
    const row = model.elements[id];
    if (!live(row) || !row || !(row.kind === "view" || row.kind === "sheet" || (row.kind === "drawing_underlay" && row.calibration))) {
      throw new Error("Pin an existing plan view, sheet or calibrated drawing in the common model.");
    }
    return { elementId: id, version: row.version, ...(row.kind === "drawing_underlay" ? { source: row.source, calibration: row.calibration } : {}) };
  });
  const equipment = model.elements[spec.equipmentId];
  if (!live(equipment) || equipment?.kind !== "part") throw new Error("Choose one live placed equipment part for both regions.");
  const type = model.elements[equipment.typeId];
  const level = model.elements[equipment.levelId];
  const placed = live(type) && type?.kind === "part_type" && level?.kind === "level" && equipment.planned === undefined &&
    readable(equipment.position) && Number.isFinite(equipment.rotationDeg);
  // The model's existing plan bounds are a conservative envelope, not a clash calculation against a solid.
  const footprint = placed ? partFootprint(type, equipment) : null;
  const requiredClearances = placed ? partClearances(model, equipment) : [];
  const clearances = spec.clearanceIds.map((id) => {
    const native = requiredClearances.find((row) => row.id === id);
    const fit = native && placed ? fitClearance(model, native, equipment) : null;
    return { id, envelope: fit?.envelope ?? null, heightBandMm: fit?.heightBandMm ?? null,
      missing: fit?.missing ?? "The named service envelope is absent or not measurable in plan." };
  });
  const inlets = spec.inletIds.map((id) => {
    const pin = placed ? portInfoIn(model.elements, { elementId: equipment.id, port: id }, equipment.levelId) : null;
    return { id, atMm: pin && readable(pin.position) && Number.isFinite(pin.position.z) ? { ...pin.position } : null,
      direction: pin && readable(pin.direction) && Number.isFinite(pin.direction.z) ? { ...pin.direction } : null };
  });
  const basis = { modelId: model.modelId, revision: model.revision, drawingBasis, equipment: { id: equipment.id, version: equipment.version,
    mark: equipment.mark, typeId: equipment.typeId, typeVersion: type?.version ?? null, levelId: equipment.levelId,
    positionMm: equipment.position, orientationDeg: Number.isFinite(equipment.rotationDeg) ? equipment.rotationDeg : null },
    footprint: footprint && areaOk(footprint) ? footprint : null, inlets,
    clearances: clearances.map(({ id, envelope, heightBandMm }) => ({ id, envelope, heightBandMm })) };
  const basisId = `sha256:${sha256HexOf(canonicalize(["room-fit-v1", basis]))}`;
  const variants = spec.variants.map(({name, regionId}) => {
    const row = model.elements[regionId];
    const space = live(row) && row?.kind === "space" ? row : null;
    const zone = live(row) && row?.kind === "zone" && row.purpose === "firm:fit_review_region" ? row : null;
    const bounds = space?.bounds;
    const raw = space?.levelId === equipment.levelId && (bounds?.kind === "outline" || (bounds?.kind === "bounded" && !bounds.open))
      ? bounds.outline : zone?.bounds?.kind === "outline" && zone.bounds.levelId === equipment.levelId ? zone.bounds.outline : null;
    // Work on small reviewed native outlines only. Multi-room unions, holes and a retained open outline are not presumed measurable.
    const outline = raw && raw.length <= 256 && !outlineProblem(raw) ? raw : null;
    return { name, regionId, regionName: space ? spaceLabel(space) : zone?.name ?? null, regionVersion: space?.version ?? zone?.version ?? null, outline,
      footprint: checkEnvelope(outline, basis.footprint, "The part has no measurable placed plan footprint."),
      inlets: inlets.map(({ id, atMm }): EnvelopeCheck & { readonly id: string } => !outline || !atMm ? {
        id, status: "unmeasurable", reason: !outline ? "The plan region is not measured." : "This named inlet has no readable position.",
      } : { id, status: pointInPolygon(atMm, outline, EPS_MM) ? "inside_plan" : "crosses_plan" }),
      clearances: clearances.length ? clearances.map(({ id, envelope, missing }) => ({ id, ...checkEnvelope(outline, envelope, missing) }))
        : [{ id: null, status: "unmeasurable" as const, reason: "No service clearance was declared." }],
    };
  });
  return { basis, basisId, variants, review: "geometry_only" as const,
    notChecked: ["clear height and obstructions", "access and removal path", "service routing and connection", "code compliance and approval"] };
}
