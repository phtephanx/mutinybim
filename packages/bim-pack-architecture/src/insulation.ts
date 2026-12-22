// SPDX-License-Identifier: Apache-2.0
import {
  activeClassRegistry, areaPlacementMatchesOutline, planRings, classSolidsFace, elementsOfKind, flatSlabTopOffsetMm, hostedIds, HOST_VOID_POINT,
  isLiveElement, kindRowOf, normalizeLevelName, resolveLevelRef, tiltedZ,
  type Beam, type BimElement, type Level, type ModelState, type Slab,
} from "@permitzip/bim-kernel";
import { activePackSet } from "@permitzip/bim-kernel/packs";
import { convexBoundary, elementShape, penetration, planarGap, plateSolid, plateSolids, type Convex, type PlanarGap, type CutPlate } from "@permitzip/bim-lint";
import { measureIn, type Measure } from "@permitzip/bim-units";
import { asRoof, roofPlane } from "./kinds";

type Elements = ModelState["elements"];
type HoldsAll = (kind: string) => boolean;
const EPS_MM = 1e-6; // Projection noise, independent of the requested tolerance.
// Bound the per-pair edge cross products on an explicit, interactive check.
const MAX_CORNERS = 64;
const positive = (n: number | undefined) => n !== undefined && Number.isFinite(n) && n > 0;
const mm = (m?: Measure) => m?.kind === "length" && Number.isFinite(m.value) ? measureIn(m, "mm") : NaN;

export interface InsulationPenetrationSpec {
  readonly insulationId: string;
  readonly counterpartId: string;
  /** Minimum solid overlap to flag. Defaults to 1 mm. */
  readonly tolerance?: Measure;
}

export interface InsulationPenetrationResult {
  readonly insulationId: string;
  readonly counterpartId: string;
  readonly status: "clear" | "collision" | "not_verified";
  readonly penetrationMm?: number;
  readonly toleranceMm?: number;
  readonly reason?: string;
}

export interface InsulationFitSpec {
  readonly insulationId: string;
  readonly liningId: string;
  /** Convex patch in plan on the named insulation face, corners in order. */
  readonly interface: {
    readonly face: "underside" | "top";
    readonly outline: readonly { readonly x: Measure; readonly y: Measure }[];
  };
  /** Zero requests contact. Omission never implies contact. */
  readonly expectedGap?: Measure;
  readonly tolerance: Measure;
}

export interface InsulationFitResult extends Partial<PlanarGap> {
  readonly insulationId: string;
  readonly liningId: string;
  readonly status: "fit" | "mismatch" | "not_verified";
  readonly expectedGapMm?: number;
  readonly toleranceMm?: number;
  readonly reason?: string;
}

/** Types can determine a solid's body or whether an attachment cuts its host. */
function typeIssue(elements: Elements, el: BimElement): string | null {
  if (!("typeId" in el) || el.typeId === undefined) return null;
  const type = typeof el.typeId === "string" && el.typeId ? elements[el.typeId] : undefined;
  if (isLiveElement(type) && (el.kind === "part"
    ? type.kind === "part_type"
    : type.kind === "element_type" && (type.forKinds === undefined ||
      (Array.isArray(type.forKinds) && type.forKinds.every(kind => typeof kind === "string") && type.forKinds.includes(el.kind))))) return null;
  return `Include the referenced type ${el.typeId} for ${el.id}.`;
}

function readIssue(elements: Elements, el: BimElement | undefined, holdsAll: HoldsAll): string | null {
  if (!isLiveElement(el)) return "Read both selected elements.";
  const issue = typeIssue(elements, el);
  if (issue) return issue;
  if (el.kind === "slab" || el.kind === "beam") {
    const p = el.placement;
    if (!p && !holdsAll("level")) return `Read all levels to locate legacy element ${el.id}.`;
    if (p && (p.kind === "area" || p.kind === "line") && p.vertical !== "top" && p.vertical !== "center" && p.vertical !== "bottom") {
      return `The vertical placement of ${el.id} is unsupported.`;
    }
  }
  for (const row of activePackSet().items(HOST_VOID_POINT)) {
    if (!row.hostKinds.includes(el.kind)) continue;
    if (!holdsAll(row.kind)) return `Read the complete model to check ${el.id} for ${row.kind} cutters.`;
    for (const id of hostedIds(elements, el.id)) {
      const attachment = elements[id];
      if (!isLiveElement(attachment) || attachment.kind !== row.kind) continue;
      const missing = typeIssue(elements, attachment);
      if (missing) return missing;
      // The host-void contract uses an explicit null for a surface mount.
      // An unreadable attachment cannot establish an intact face.
      const unknown = `Could not determine whether ${id} cuts ${el.id}.`;
      try {
        const opening = row.voidOf(attachment, el, elements);
        if (opening !== null) return opening ? `Select an uncut solid in place of ${el.id}.` : unknown;
      } catch {
        // not skipped: the message says it couldn't be determined
        return unknown;
      }
    }
  }
  return null;
}

function usableLevel(level: BimElement | undefined): level is Level {
  return isLiveElement(level) && level.kind === "level" && Number.isFinite(level.elevationMm);
}

/** An explicit placement is authoritative. An old partition may store a name or an ID. */
function verifiedLevel(elements: Elements, el: Beam | Slab): Level | null {
  if (el.placement) {
    const level = elements[el.placement.levelId];
    return usableLevel(level) ? level : null;
  }
  const raw = el.partition?.level;
  const ref = typeof raw === "string" && raw.trim();
  if (!ref) return null;
  const levels = elementsOfKind(elements, "level").filter(isLiveElement);
  if (levels.some(l => typeof l.name !== "string")) return null;
  const resolved = resolveLevelRef(levels, ref);
  if (!resolved.ok || !usableLevel(resolved.level)) return null;
  // A partition can contain an opaque ID. Trimming must not move the solid.
  if (raw !== ref && levels.some(l => (l.id === raw || l.name === raw) && l.id !== resolved.level.id)) return null;
  // Generic resolution prefers an ID. A legacy partition can instead name
  // another storey, including by a normalized spelling of its name.
  if (resolved.level.id === ref) {
    const key = normalizeLevelName(ref);
    if (levels.some(l => l.id !== ref && (l.name === ref || (key && normalizeLevelName(l.name) === key)))) return null;
  }
  return resolved.level;
}

/** Only authored, single-plane plates. An assembly's material layers do not supply separate solids. */
function plate(elements: Elements, el: BimElement): CutPlate | null {
  if (classSolidsFace(el, elements, activeClassRegistry())) return null;
  if (el.kind === "slab") {
    const p = el.placement;
    if (p && (p.kind !== "area" || p.slope || !Number.isFinite(p.offsetMm) || !areaPlacementMatchesOutline(el.outline, p))) return null;
    const rings = planRings(el);
    if (!rings || rings.holes.some(h => h.length > MAX_CORNERS)) return null;
    const level = verifiedLevel(elements, el);
    const outline = el.outline.length <= MAX_CORNERS && convexBoundary(el.outline);
    if (!level || !outline || !positive(el.thickness)) return null;
    const z1 = level.elevationMm + flatSlabTopOffsetMm(el);
    return Number.isFinite(z1) ? { outline, holes: rings.holes, z0: z1 - el.thickness, z1 } : null;
  }
  const roof = asRoof(el);
  if (!roof || !kindRowOf(el.kind)?.solid || !positive(roof.thicknessMm) || roof.form === "gable" || roof.form === "hip") return null;
  // The tolerant renderer ignores unrecognised fields. A verifier must not flatten them.
  if ((roof.form === "shed" && !roof.slope?.rise) || (roof.form === "flat" && roof.slope?.rise)
    || ("form" in el && el.form !== undefined && !roof.form)
    || ("slope" in el && el.slope !== undefined && !roof.slope)
    || ("baseOffsetMm" in el && el.baseOffsetMm !== undefined && !Number.isFinite(el.baseOffsetMm))) return null;
  if (roof.holes?.some(h => h.length > MAX_CORNERS)) return null;
  const level = elements[roof.levelId];
  const outline = roof.outline.length <= MAX_CORNERS && convexBoundary(roof.outline);
  if (!usableLevel(level) || !outline) return null;
  const plane = roofPlane(roof);
  const tilt = plane ? { at: plane.low, rise: plane.rise } : undefined;
  const z0 = level.elevationMm + roof.baseOffsetMm;
  const z1 = z0 + roof.thicknessMm;
  if (!outline.every(p => Number.isFinite(tiltedZ(z0, tilt, p)) && Number.isFinite(tiltedZ(z1, tilt, p)))) return null;
  return { outline, holes: roof.holes, z0, z1, tilt };
}

function beamPieces(elements: Elements, el: Beam): readonly Convex[] | null {
  const p = el.placement;
  if (p && (p.kind !== "line" || p.rollDeg || p.lateral !== "center"
    || !Number.isFinite(p.startOffsetMm) || !Number.isFinite(p.endOffsetMm))) return null;
  const level = verifiedLevel(elements, el);
  if (!level || classSolidsFace(el, elements, activeClassRegistry())) return null;
  const type = el.typeId ? elements[el.typeId] : undefined;
  const size = type?.kind === "element_type" ? type.size : undefined;
  // Class bodies can substitute a default section. Only use a dimensioned
  // rectangular beam, including older beams located by their partition.
  if (!positive(el.widthMm ?? size?.widthMm) || !positive(el.depthMm ?? size?.depthMm)) return null;
  const pieces = elementShape(elements, el, () => level.elevationMm)?.pieces();
  return pieces?.every(c => c.points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z))) ? pieces : null;
}

/** A positive minimum separating-axis overlap proves volume for these nondegenerate convex solids. */
export function checkInsulationPenetration(elements: Elements, spec: InsulationPenetrationSpec, holdsAll: HoldsAll): InsulationPenetrationResult {
  const { insulationId, counterpartId } = spec;
  const ids = { insulationId, counterpartId };
  const toleranceMm = spec.tolerance === undefined ? 1 : mm(spec.tolerance);
  if (!Number.isFinite(toleranceMm) || toleranceMm < 0) return { ...ids, status: "not_verified", reason: "Give a nonnegative length tolerance." };
  const a = elements[insulationId], b = elements[counterpartId];
  const issue = readIssue(elements, a, holdsAll) ?? readIssue(elements, b, holdsAll);
  if (issue) return { ...ids, status: "not_verified", reason: issue };
  const first = a && plate(elements, a);
  const second = b && b.kind !== "beam" ? plate(elements, b) : null;
  const pieces = b?.kind === "beam" ? beamPieces(elements, b) : second && plateSolids(second);
  if (a === b || !first || !pieces || !pieces.length) {
    return { ...ids, status: "not_verified", reason: "Check that each solid has one unambiguous level. Use distinct convex flat or shed roofs or flat slabs (up to 64 outer corners and 64 per opening). A dimensioned rectangular beam can also be the counterpart." };
  }
  const solids = plateSolids(first);
  if (!solids) return { ...ids, status: "not_verified", reason: "Check the insulation opening geometry." };
  let depth = 0;
  for (const solid of solids) for (const piece of pieces) depth = Math.max(depth, penetration(solid, piece));
  if (!Number.isFinite(depth)) return { ...ids, status: "not_verified", reason: "Check the solid dimensions." };
  // A cell boundary can split a physical overlap into two narrow slivers.
  // If only that artificial boundary puts us under tolerance, don't certify clearance.
  if (depth > EPS_MM && depth <= toleranceMm + EPS_MM && (first.holes?.length || second?.holes?.length)) {
    const envelope = plateSolid(first);
    const gross = second ? [plateSolid(second)] : pieces;
    if (gross.some(piece => penetration(envelope, piece) > toleranceMm + EPS_MM)) {
      return { ...ids, status: "not_verified", reason: "The overlap at an opening cannot be bounded within tolerance." };
    }
  }
  return { ...ids, toleranceMm, penetrationMm: depth <= EPS_MM ? 0 : depth, status: depth > toleranceMm + EPS_MM ? "collision" : "clear" };
}

export function checkInsulationFit(elements: Elements, spec: InsulationFitSpec, holdsAll: HoldsAll): InsulationFitResult {
  const { insulationId, liningId, interface: patch } = spec;
  const ids = { insulationId, liningId };
  const expectedGapMm = mm(spec.expectedGap), toleranceMm = mm(spec.tolerance);
  const outline = Array.isArray(patch?.outline) && patch.outline.length <= MAX_CORNERS
    && convexBoundary(patch.outline.map(p => ({ x: mm(p?.x), y: mm(p?.y) })));
  if (!outline || (patch.face !== "top" && patch.face !== "underside")) {
    return { ...ids, status: "not_verified", reason: "Specify the insulation face and a convex plan outline with 3 to 64 corners in order." };
  }
  const a = elements[insulationId], b = elements[liningId];
  const issue = readIssue(elements, a, holdsAll) ?? readIssue(elements, b, holdsAll);
  if (issue) return { ...ids, status: "not_verified", reason: issue };
  const first = a && plate(elements, a);
  const second = b && plate(elements, b);
  const gap = a !== b && first && second && planarGap(first, second, patch.face, outline);
  if (!gap) return { ...ids, status: "not_verified", reason: "Check that each opposing plate has one unambiguous level. Use distinct convex flat or shed roofs or flat slabs (up to 64 outer corners and 64 per opening)." };
  if (!Number.isFinite(expectedGapMm) || expectedGapMm < 0 || !Number.isFinite(toleranceMm) || toleranceMm < 0) {
    return { ...ids, ...gap, status: "not_verified", reason: "Supply a nonnegative expected gap (zero for contact) and tolerance as lengths." };
  }
  // An area ratio can round up to one even with a corner missing.
  const fits = gap.fullCoverage && gap.minGapMm !== undefined && gap.maxGapMm !== undefined
    && gap.minGapMm >= expectedGapMm - toleranceMm - EPS_MM && gap.maxGapMm <= expectedGapMm + toleranceMm + EPS_MM;
  return { ...ids, ...gap, expectedGapMm, toleranceMm, status: fits ? "fit" : "mismatch" };
}
