import { DEDICATED_SPACE_RULE, clearanceFaceElevation, clearancePurpose, derivedZonesOfHost, derivedZoneTop, disciplineOfCategory, elementsOfKind, hostName, hostState, isAnalyticalStandIn, lengthText, partBaseMm, partClearances, partSweep, unitSystemOf, type BimElement, type Discipline, type PartInstance, type PlacedClearance, type PartPosition, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { sweepHasReach, sweptEnclosure } from "../../clearance-reach";
import { openingKeepOutZones, type Opening } from "@permitzip/bim-kernel";
import { measurePair, prismConvex, type Aabb, type Convex } from "../../geometry/convex";
import { linkedClearanceMiss, linkedTopAt } from "../../geometry/linked-faces";
import type { BodyRecord } from "../../index-state";
import { convexHull2, sweepWitnessPieces } from "../../shapes";
import type { LinkedElement, LinkedKind } from "../../types";
import { clip, feet } from "../format";
import type { RuleContext, RuleDef } from "../registry";

/**
 * Space and support, from the parts' own data (kernel spatial.ts):
 *
 * - clearance-intrusion: something solid inside a part's clearance zone
 *   (service access, combustibles, economizer access, NEC 110.26 working
 *   space). Zones are never bodies themselves, so two zones may overlap.
 * - hostFinding: the floating-equipment rule asks this first for a part that
 *   says what it stands on, so a stated host and curb win over a guess from
 *   the surfaces under it, and a host that is gone is said plainly. A part
 *   over an opening in its host slab is told apart from a missing host: a
 *   curb bearing on the slab round the opening (a fan over a shaft) stands.
 */

const MM_PER_IN = 25.4;
export const INCOMPLETE_TRAVEL_COVERAGE = "Incomplete clearance coverage";
/** Linked things that don't take up the space (rooms, holes, ceilings). */
const NOT_SOLID: ReadonlySet<LinkedKind> = new Set(["space", "opening", "covering"]);

/** The zone as a solid, pulled in by the tolerance on every side so touching its floor or the part's face doesn't count. */
function zoneSolid(z: Pick<PlacedClearance, "corners" | "bottomMm" | "topMm">, tolMm: number): { convex: Convex; box: Aabb } | null {
  const [c0, c1, , c3] = z.corners;
  const len = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(b.x - a.x, b.y - a.y);
  const lu = len(c0, c1);
  const lv = len(c0, c3);
  if (lu <= 2 * tolMm || lv <= 2 * tolMm || z.topMm - z.bottomMm <= 2 * tolMm) return null;
  const u = { x: (c1.x - c0.x) / lu, y: (c1.y - c0.y) / lu };
  const v = { x: (c3.x - c0.x) / lv, y: (c3.y - c0.y) / lv };
  const at = (a: number, b: number) => ({ x: c0.x + u.x * a + v.x * b, y: c0.y + u.y * a + v.y * b });
  const outline = [at(tolMm, tolMm), at(lu - tolMm, tolMm), at(lu - tolMm, lv - tolMm), at(tolMm, lv - tolMm)];
  const z0 = z.bottomMm + tolMm;
  const z1 = z.topMm - tolMm;
  const xs = outline.map((p) => p.x);
  const ys = outline.map((p) => p.y);
  return { convex: prismConvex(outline, z0, z1), box: { min: { x: Math.min(...xs), y: Math.min(...ys), z: z0 }, max: { x: Math.max(...xs), y: Math.max(...ys), z: z1 } } };
}

function depthOf(z: PlacedClearance): number {
  return z.face === "front" || z.face === "back" ? z.max[0] - z.min[0] : z.face === "left" || z.face === "right" ? z.max[1] - z.min[1] : z.max[2] - z.min[2];
}

function obstacleName(ctx: RuleContext, body: BodyRecord): string {
  if (body.linked) return `${body.linked.name} (linked)`;
  return body.elementId === null ? "An unidentified obstacle" : ctx.name(body.elementId);
}

function intruders(ctx: RuleContext, part: PartInstance, box: Aabb): BodyRecord[] {
  return ctx.bodiesNear(box).filter((b) => {
    if (b.elementId === part.id || b.kind === "roof") return false;
    if (b.linked) return ctx.config.include_linked && !(b.linkedKind && NOT_SOLID.has(b.linkedKind));
    if (b.elementId === null) return false;
    const el = ctx.model.elements[b.elementId];
    // The linked wall is the physical obstacle. Its analytical copy only bounds rooms for loads.
    if (isAnalyticalStandIn(el)) return false;
    // A run connected to this part meets it by design; a slab or room is what the zone stands on, not in it.
    return el !== undefined && el.kind !== "slab" && el.kind !== "room" && !ctx.joined(part.id, b.elementId);
  });
}

/** Linked kinds that can be the same equipment as one of our parts (a consultant's copy of the panel). */
const LINKED_EQUIPMENT: ReadonlySet<LinkedKind> = new Set(["mep", "other", "furniture"]);
/** A linked slab or roof can have sloping faces inside its indexed bounds. */
const LINKED_SHEETS: ReadonlySet<LinkedKind> = new Set(["slab", "roof"]);

/** Only a verified mesh miss clears a linked sheet. An overlap still measures
 * the indexed bounds, never the penetration into a sloping face. */
function clearanceOverlap(zone: Convex, body: BodyRecord, toleranceMm = 0) {
  const hit = measurePair([zone], body.pieces(), 0);
  if (hit.kind !== "overlap" || hit.depthMm <= toleranceMm) return null;
  if (body.linkedKind && LINKED_SHEETS.has(body.linkedKind) && body.trianglesMm &&
      linkedClearanceMiss(zone, body.box, body.trianglesMm)) return null;
  return hit;
}

function linkedOverlapMessage(owner: string, zone: string, depth: string, other: string): string {
  return `Linked bounds overlap ${owner}'s ${zone.toLowerCase()} by ${depth}. Verify in section. ${other}`;
}

function volume(b: Aabb): number {
  return Math.max(0, b.max.x - b.min.x) * Math.max(0, b.max.y - b.min.y) * Math.max(0, b.max.z - b.min.z);
}

/**
 * How a linked candidate stands to the part, read from what the link index
 * holds (a box and a plan hull, not the element's shape):
 * - "same": a linked MEP or proxy element whose box is mostly the part's own
 *   box, the same equipment drawn in the linked model (a consultant's copy of
 *   the panel). It is the part, not an obstacle in its zone.
 * - "surrounds": a linked element, not a slab or roof, whose plan hull holds
 *   the part's whole footprint. A solid can't wrap round the equipment, so it
 *   is hollow or runs round it (a wall sweep or soldier course along the
 *   perimeter, a railing); the hull says nothing of where it really is, so a
 *   hit on it is unverified.
 */
function linkedRelation(ctx: RuleContext, body: BodyRecord, part: PartInstance): "same" | "surrounds" | null {
  if (!body.linked || !body.linkedKind) return null;
  const own = ctx.body(part.id)?.box;
  if (!own || volume(own) <= 0) return null;
  const b = body.box;
  if (LINKED_EQUIPMENT.has(body.linkedKind) && volume(b) > 0) {
    const meet: Aabb = {
      min: { x: Math.max(own.min.x, b.min.x), y: Math.max(own.min.y, b.min.y), z: Math.max(own.min.z, b.min.z) },
      max: { x: Math.min(own.max.x, b.max.x), y: Math.min(own.max.y, b.max.y), z: Math.min(own.max.z, b.max.z) },
    };
    const small = Math.min(volume(own), volume(b));
    const large = Math.max(volume(own), volume(b));
    if (volume(meet) >= 0.5 * small && large <= 8 * small) return "same";
  }
  if (LINKED_SHEETS.has(body.linkedKind)) return null;
  let pieces: readonly Convex[];
  try {
    pieces = body.pieces();
  } catch {
    // not skipped: with no known relation the body is tested like any other
    return null;
  }
  const ring = convexHull2(pieces.flatMap((piece) => piece.points));
  if (ring.length < 3) return null;
  const area = Math.abs(ring.reduce((sum, q, i) => {
    const r = ring[(i + 1) % ring.length]!;
    return sum + q.x * r.y - r.x * q.y;
  }, 0)) / 2;
  const footprint = (own.max.x - own.min.x) * (own.max.y - own.min.y);
  if (area < 4 * footprint) return null;
  const sign = Math.sign(ring.reduce((sum, q, i) => {
    const r = ring[(i + 1) % ring.length]!;
    return sum + q.x * r.y - r.x * q.y;
  }, 0));
  const inside = (x: number, y: number) =>
    ring.every((q, i) => {
      const r = ring[(i + 1) % ring.length]!;
      return sign * ((r.x - q.x) * (y - q.y) - (r.y - q.y) * (x - q.x)) >= -1e-6;
    });
  const corners = [[own.min.x, own.min.y], [own.max.x, own.min.y], [own.max.x, own.max.y], [own.min.x, own.max.y]] as const;
  return corners.every(([x, y]) => inside(x, y)) ? "surrounds" : null;
}

/** Leads a hit on a linked element whose plan hull wraps the equipment: the finding is kept, unverified. */
const SURROUNDS_NOTE = "Unverified, its linked outline wraps the equipment: ";

/** Only use pieces to rule out contact when they cover the obstacle. */
function piecesCoverObstacle(ctx: RuleContext, obstacle: BimElement | undefined): boolean {
  switch (obstacle?.kind) {
    case "run_segment":
      return obstacle.size.shape === "rect";
    case "duct_segment":
      return obstacle.profile.shape === "rect";
    case "run_fitting":
    case "opening":
    case "beam":
      // Fittings use port-to-centre solids. Opening and beam class solids can include faceted round runs.
      return false;
    case "part": {
      const type = ctx.model.elements[obstacle.typeId];
      if (type?.kind !== "part_type" || obstacle.intakes) return false;
      const def = type.definition;
      // Analytic cylinders use inscribed polygons. Modeled parts use medium detail for their pieces.
      if (!def.model) return def.geometry.every((primitive) => primitive.kind !== "cylinder");
      return !def.model.features.some((feature) =>
        feature.kind === "imported" ||
        ("visibility" in feature && feature.visibility && feature.visibility.includes("medium") !== feature.visibility.includes("fine")));
    }
    default:
      return true;
  }
}

/** Swept boxes select candidates. A tested pair of solids can witness a hit. */
function checkSweptClearance(ctx: RuleContext, part: PartInstance, def: PartTypeDefinition, position: PartPosition, zone: PlacedClearance | undefined, tol: number): void {
  const sweep = position.sweep;
  if (!sweep) return;
  const units = unitSystemOf(ctx.model);
  const result = partSweep(def, part.values, sweep, "fine", units);
  const subject = `${part.id}/${position.id}.swept`;
  const name = position.name.toLowerCase();
  const base = partBaseMm(ctx.model, part);
  const owner = ctx.name(part.id);
  const enclosure = sweptEnclosure(zone, part, base);
  const solid = enclosure && zoneSolid(enclosure, 0);
  const hasReach = sweepHasReach(result);

  const at = { level: ctx.levelNameOf(part), x_ft: feet(part.position.x), y_ft: feet(part.position.y), z_ft: feet(base) };
  if (!hasReach || !solid) {
    const why = "refusedAt" in result ? result.why : result.uncertified ?? "The swept enclosure is unavailable.";
    ctx.emit({
      rule: "clearance-intrusion", severity: "warning", elementIds: [part.id], subject, at,
      message: clip(`${INCOMPLETE_TRAVEL_COVERAGE} for ${owner}'s ${name}. No proven travel reach. ${why}`),
    });
  }
  if ("refusedAt" in result || !zone || !solid) return;
  const samples: Convex[][] = [];
  for (const body of intruders(ctx, part, solid.box)) {
    const relation = linkedRelation(ctx, body, part);
    if (relation === "same") continue;
    const obstacle = body.elementId ? ctx.model.elements[body.elementId] : undefined;
    const rectangularRun = obstacle?.kind === "run_segment" && obstacle.size.shape === "rect";
    let obstaclePieces: readonly Convex[] = [];
    if (rectangularRun || (hasReach && piecesCoverObstacle(ctx, obstacle))) {
      try {
        obstaclePieces = body.pieces();
      } catch {
        // not skipped: the candidate is kept and reported as unverified
      }
      if (obstaclePieces.length && measurePair([solid.convex], obstaclePieces, 0).kind !== "overlap") continue;
    }
    // A rectangular straight run is its solid prism. Fallback boxes and hulls cannot witness contact.
    const exact = rectangularRun ? obstaclePieces : [];
    let witness: { value: number; depth: number } | undefined;
    if (exact.length) {
      for (const [i, state] of result.states.entries()) {
        const pieces = samples[i] ??= sweepWitnessPieces(state, part, base);
        const hit = measurePair(pieces, exact, 0);
        if (hit.kind === "overlap" && hit.depthMm > tol + 1e-6) {
          witness = { value: state.value, depth: hit.depthMm };
          break;
        }
      }
    }
    const other = obstacleName(ctx, body);
    const motion = result.uncertified ? "uncertified travel" : "travel";
    const message = witness
      ? `Tested pose ${sweep.param} = ${Math.round(witness.value * 1e6) / 1e6} (${motion}): ${other} is ${lengthText(witness.depth, units)} into ${owner}'s ${name}`
      : `Possible contact during ${motion} in ${owner}'s ${name} with ${other}. Contact remains unverified.${relation === "surrounds" ? " Its linked plan outline wraps the equipment; check it in 3D." : ""}`;
    ctx.emit({
      rule: "clearance-intrusion",
      severity: witness && clearancePurpose(zone.purpose)?.severity === "error" ? "error" : "warning",
      elementIds: body.elementId ? [part.id, body.elementId] : [part.id], subject, at,
      ...(body.linked ? { linked: [body.linked] } : {}),
      message: clip(message),
    });
  }
}

function checkOpeningZones(ctx: RuleContext, opening: Opening): void {
  for (const zone of openingKeepOutZones(ctx.model, opening)) {
    const solid = zoneSolid(zone, 0);
    if (!solid) continue;
    for (const body of ctx.bodiesNear(solid.box)) {
      if (body.elementId === opening.id || body.elementId === opening.hostId) continue;
      if (body.elementId && !ctx.coexists(opening.id, body.elementId)) continue;
      if (body.linked && (!ctx.config.include_linked || (body.linkedKind && NOT_SOLID.has(body.linkedKind)))) continue;
      const hit = clearanceOverlap(solid.convex, body, ctx.config.tolerance_in * MM_PER_IN);
      if (!hit) continue;
      const [a, , c] = zone.corners;
      const obstacle = obstacleName(ctx, body);
      const depth = lengthText(hit.depthMm, unitSystemOf(ctx.model));
      const owner = ctx.name(opening.id);
      ctx.emit({
        rule: "clearance-intrusion", severity: "warning", subject: zone.id,
        elementIds: body.elementId ? [opening.id, body.elementId] : [opening.id],
        ...(body.linked ? { linked: [body.linked] } : {}),
        at: { level: ctx.levelNameOf(opening), x_ft: feet((a.x + c.x) / 2), y_ft: feet((a.y + c.y) / 2), z_ft: feet(zone.bottomMm) },
        message: clip(body.linked
          ? linkedOverlapMessage(owner, zone.name, depth, obstacle)
          : `${obstacle} is ${depth} into ${owner}'s ${zone.name.toLowerCase()}.`),
      });
    }
  }
}

export const clearanceRules: readonly RuleDef[] = [
  {
    id: "clearance-intrusion",
    version: 3,
    pack: "clearance",
    severity: "error",
    title: "Something inside a part's clearance or an opening's fixed keep-out zone",
    scope: "element",
    kinds: ["part", "opening"],
    available: (ctx) => {
      // The edit visits its local owners and the reach index already includes distant
      // zones. Check those directly instead of deriving every opening twice per edit.
      if (ctx.scopedEdit) return null;
      for (const el of elementsOfKind(ctx.model.elements, "part_type", "part")) {
        if ((el.kind === "part_type" && (el.definition.clearances?.length || el.definition.positions?.length)) || (el.kind === "part" && el.clearances)) return null;
      }
      for (const opening of elementsOfKind(ctx.model.elements, "opening")) {
        if (openingKeepOutZones(ctx.model, opening).length) return null;
      }
      return "No part or opening in this model has clearance zones yet";
    },
    run: (ctx, el) => {
      if (el.kind === "opening") return checkOpeningZones(ctx, el);
      if (el.kind !== "part" || el.planned !== undefined) return;
      const tol = ctx.config.tolerance_in * MM_PER_IN;
      const owner = ctx.name(el.id);
      const units = unitSystemOf(ctx.model);
      const reported = new Set<string>();
      const zones = partClearances(ctx.model, el);
      const type = ctx.model.elements[el.typeId];
      const sweeps = new Set<string>();
      if (type?.kind === "part_type") {
        for (const position of type.definition.positions ?? []) {
          if (position.role !== "travel" || !position.sweep) continue;
          const id = `${position.id}.swept`;
          sweeps.add(id);
          checkSweptClearance(ctx, el, type.definition, position, zones.find((zone) => zone.id === id), tol);
        }
      }
      for (const zone of zones) {
        if (sweeps.has(zone.id)) continue;
        // Dedicated zones keep out only foreign systems: dedicated-space-intrusion reports them.
        if (zone.excludes === "foreign_systems") continue;
        const solid = zoneSolid(zone, tol);
        if (!solid) continue;
        for (const body of intruders(ctx, el, solid.box)) {
          if (reported.has(body.key)) continue;
          const relation = linkedRelation(ctx, body, el);
          if (relation === "same") continue;
          const m = clearanceOverlap(solid.convex, body);
          if (!m) continue;
          reported.add(body.key);
          const other = obstacleName(ctx, body);
          const hard = clearancePurpose(zone.purpose)?.severity === "error" && relation !== "surrounds";
          const cx = (zone.corners[0].x + zone.corners[2].x) / 2;
          const cy = (zone.corners[0].y + zone.corners[2].y) / 2;
          ctx.emit({
            rule: "clearance-intrusion",
            severity: hard ? "error" : "warning",
            elementIds: body.elementId ? [el.id, body.elementId] : [el.id],
            ...(body.linked ? { linked: [body.linked] } : {}),
            at: { level: ctx.levelNameOf(el), x_ft: feet(cx), y_ft: feet(cy), z_ft: feet(zone.bottomMm) },
            // The mesh check can reject an overlap, but m still measures the indexed bounds.
            message: body.linked
              ? clip((relation === "surrounds" ? SURROUNDS_NOTE : "") + linkedOverlapMessage(owner, zone.name, lengthText(m.depthMm, units), other))
              : clip(`${other} is ${lengthText(m.depthMm, units)} into ${owner}'s ${zone.name.toLowerCase()} (${lengthText(depthOf(zone), units)} ${zone.face})`),
            fix: body.linked
              ? { tool: "bim_move_elements", hint: clip(`Check the actual surface in section before moving ${owner} to clear ${other}`, 120) }
              : { tool: "bim_move_elements", hint: clip(`move ${other} out of ${owner}'s ${zone.name.toLowerCase()}, or move ${owner}`, 120) },
          });
        }
      }
    },
  },
  {
    id: "dedicated-space-intrusion",
    version: 1,
    pack: "clearance",
    severity: "error",
    title: "A duct, pipe or other foreign system in the dedicated space for electrical equipment (NEC 110.26(E))",
    scope: "element",
    kinds: ["part"],
    run: (ctx, el) => {
      if (el.kind !== "part") return;
      // The dedicated space is a derived zone (kernel spaces/derived-zones.ts), so every pack and the Spaces panel read the same region.
      const regions = derivedZonesOfHost(ctx.model, el, DEDICATED_SPACE_RULE);
      if (regions.length === 0) return;
      const tol = ctx.config.tolerance_in * MM_PER_IN;
      const owner = ctx.name(el.id);
      const units = unitSystemOf(ctx.model);
      const own = disciplineOfElement(ctx, el);
      const reported = new Set<string>();
      for (const region of regions) {
        const zone = region.clearance;
        if (!zone) continue;
        const { x: cx, y: cy } = region.centre;
        const top = derivedZoneTop(region, buildingAbove(ctx, zone, cx, cy));
        const cut: PlacedClearance = { ...zone, topMm: top.topMm };
        const solid = zoneSolid(cut, tol);
        if (!solid) continue;
        const cite = zone.cite ?? "its code clause";
        for (const body of intruders(ctx, el, solid.box)) {
          if (reported.has(body.key) || !isForeign(ctx, body, own)) continue;
          const relation = linkedRelation(ctx, body, el);
          if (relation === "same") continue;
          const m = measurePair([solid.convex], body.pieces(), 0);
          if (m.kind !== "overlap") continue;
          reported.add(body.key);
          const other = obstacleName(ctx, body);
          const depth = lengthText(depthOf(zone), units);
          const space = zone.fromFloor ? `dedicated space for ${owner}` : `dedicated space above ${owner}`;
          const reach =
            top.endsAt === "suspended_ceiling"
              ? `below its suspended ceiling`
              : top.endsAt === "structure"
                ? `below the structure`
                : zone.fromFloor
                  ? `floor to ${depth} above ${zone.depthFromFace ? "equipment" : "floor"}${top.structureAssumed ? ", structural ceiling unknown" : ""}`
                  : top.structureAssumed
                    ? `within ${depth}; no structural ceiling known, so taken to ${depth}`
                    : `within ${depth}`;
          ctx.emit({
            rule: "dedicated-space-intrusion",
            severity: relation === "surrounds" ? "warning" : "error",
            elementIds: body.elementId ? [el.id, body.elementId] : [el.id],
            ...(body.linked ? { linked: [body.linked] } : {}),
            at: { level: ctx.levelNameOf(el), x_ft: feet(cx), y_ft: feet(cy), z_ft: feet(zone.bottomMm) },
            message: clip(`${relation === "surrounds" ? SURROUNDS_NOTE : ""}${other} is in the ${space} (${reach}): ${cite}`),
            fix: { tool: "bim_move_elements", hint: clip(`move ${other} out of the ${space}, or move ${owner}`, 120) },
          });
        }
      }
    },
  },
];

/** The trade an element belongs to, for "foreign to the installation". */
function disciplineOfElement(ctx: RuleContext, el: BimElement): Discipline | null {
  switch (el.kind) {
    case "part": {
      const type = ctx.model.elements[el.typeId];
      return type?.kind === "part_type" ? disciplineOfCategory(type.definition.category) : null;
    }
    case "run_segment":
    case "run_fitting":
      return el.domain === "conduit" ? "electrical" : el.domain === "duct" ? "mechanical" : "plumbing";
    case "duct_segment":
    case "tap":
    case "elbow":
    case "terminal":
    case "equipment":
    case "riser_segment":
      return "mechanical";
    default:
      return null;
  }
}

const SYSTEM_DISCIPLINES: ReadonlySet<Discipline> = new Set(["mechanical", "plumbing", "fire_protection", "electrical"]);
const ELECTRICAL_IFC = /cable|conduit|electric|lightfixture|lamp|outlet|switchingdevice|protectivedevice/i;

/** A duct, pipe or another trade's equipment: a system foreign to the part's own trade. Walls, slabs and rooms are not systems. */
function isForeign(ctx: RuleContext, body: BodyRecord, own: Discipline | null): boolean {
  if (body.linked) return body.linkedKind === "mep" && !(own === "electrical" && ELECTRICAL_IFC.test(body.linked.ifcClass));
  const el = body.elementId ? ctx.model.elements[body.elementId] : undefined;
  if (!el) return false;
  const d = disciplineOfElement(ctx, el);
  return d !== null && SYSTEM_DISCIPLINES.has(d) && d !== own;
}

/** The structure (lowest slab or roof underside above the reference face) and a linked suspended ceiling over the zone's centre, as model elevations. */
function buildingAbove(ctx: RuleContext, zone: PlacedClearance, x: number, y: number): { structureMm: number | null; suspendedCeilingMm: number | null } {
  let structureMm: number | null = null;
  const face = clearanceFaceElevation(zone);
  for (const s of ctx.surfacesAt(x, y)) {
    if ((s.kind !== "slab" && s.kind !== "roof") || s.bottom <= face) continue;
    if (structureMm === null || s.bottom < structureMm) structureMm = s.bottom;
  }
  if (!zone.endsAtSuspendedCeiling) return { structureMm, suspendedCeilingMm: null };
  let suspendedCeilingMm: number | null = null;
  const probe = { min: { x: x - 1, y: y - 1, z: zone.bottomMm }, max: { x: x + 1, y: y + 1, z: zone.topMm } };
  for (const b of ctx.bodiesNear(probe)) {
    if (b.linkedKind !== "covering" || b.box.min.z <= zone.bottomMm) continue;
    if (suspendedCeilingMm === null || b.box.min.z < suspendedCeilingMm) suspendedCeilingMm = b.box.min.z;
  }
  return { structureMm, suspendedCeilingMm };
}

// An index is immutable for one linked version and placement. Build this
// lookup once, preserving ambiguity instead of letting file order pick a roof.
const linkedHosts = new WeakMap<readonly LinkedElement[], Map<string, LinkedElement | null>>();
function linkedHost(elements: readonly LinkedElement[], id: string): LinkedElement | null | undefined {
  let byId = linkedHosts.get(elements);
  if (!byId) {
    byId = new Map();
    for (const el of elements) byId.set(el.globalId, byId.has(el.globalId) ? null : el);
    linkedHosts.set(elements, byId);
  }
  return byId.get(id);
}

/**
 * For a part that names its host: the floating-equipment finding (or none
 * when it sits on it), worded from the host. Undefined when the part names no
 * host and the surface rules should decide.
 */
export function hostFinding(ctx: RuleContext, el: BimElement): Parameters<RuleContext["emit"]>[0] | null | undefined {
  if (el.kind !== "part" || !el.host) return undefined;
  const state = hostState(ctx.model, el);
  const units = unitSystemOf(ctx.model);
  const name = ctx.name(el.id);
  const at = { level: ctx.levelNameOf(el), x_ft: feet(el.position.x), y_ft: feet(el.position.y), z_ft: feet(state.topMm ?? 0) };
  if (state.status === "unsupported") {
    return { rule: "floating-equipment", severity: "warning", elementIds: [el.id], at, message: clip(`${name}: ${state.label}`), fix: { tool: "bim_set_part_host", hint: `stand ${name} on another slab or roof, or remove_host` } };
  }
  if (state.status === "missing") {
    return { rule: "floating-equipment", severity: "warning", elementIds: [el.id], at, message: clip(`${name} has nothing under it: its host ${hostName(ctx.model, el.host)} is gone`), fix: { tool: "bim_set_part_host", hint: `stand ${name} on another slab or roof, or remove_host` } };
  }
  // The host slab is there; the part is over an opening in it. A curb bearing on the slab round the opening (a fan over a shaft) stands.
  if (state.status === "over_opening") {
    return { rule: "floating-equipment", severity: "warning", elementIds: [el.id], at, message: clip(`${name} has nothing under it: it is over an opening in its host ${hostName(ctx.model, el.host)}, with none of the slab under its footprint`), fix: { tool: "bim_move_elements", hint: clip(`move ${name} so its curb bears on the slab round the opening, or stand it on another slab`, 120) } };
  }
  const host = el.host;
  if (host.kind === "linked" && ctx.config.include_linked) {
    // One IFC version may be placed several times. A stable link names one
    // placement. A legacy model ID can only identify a unique placement.
    const stable = ctx.linked.filter(m => m.linkId === host.referenceId);
    const matches = stable.length ? stable : ctx.linked.filter(m => m.modelId === host.referenceId);
    if (matches.length > 1) {
      return { rule: "floating-equipment", severity: "warning", elementIds: [el.id], at,
        message: clip(`${name}'s host ${host.name} matches more than one linked placement. Choose the intended link before seating it again.`) };
    }
    const model = matches[0];
    const element = model && host.globalId ? linkedHost(model.elements, host.globalId) : undefined;
    if (model && element === null) {
      return { rule: "floating-equipment", severity: "warning", elementIds: [el.id], at,
        message: clip(`${name}'s host ${host.name} matches more than one element in ${model.label}. Check the linked IFC IDs before seating it again.`) };
    }
    if (model && host.globalId && !element) {
      return { rule: "floating-equipment", severity: "warning", elementIds: [el.id], at, message: clip(`${name}'s host ${host.name} is no longer in ${model.label}`), fix: { tool: "bim_set_part_host", hint: `stand ${name} on the roof as the linked model has it now` } };
    }
    if (element) {
      // A pitched deck's high edge is not its elevation under the part.
      const local = element.trianglesMm && (element.kind === "slab" || element.kind === "roof")
        ? linkedTopAt(element.trianglesMm, el.position.x, el.position.y)
        : undefined;
      const top = local ?? element.box[5];
      const moved = top - host.topMm;
      if (Math.abs(moved) > ctx.config.tolerance_in * MM_PER_IN) {
        return { rule: "floating-equipment", severity: "warning", elementIds: [el.id], linked: [{ modelId: model?.modelId ?? host.referenceId, globalId: element.globalId, name: element.name, ifcClass: element.ifcClass }], at, message: clip(`${host.name} (linked) moved ${moved > 0 ? "up" : "down"} ${lengthText(Math.abs(moved), units)} since ${name} was stood on it`), fix: { tool: "bim_set_part_host", hint: `stand ${name} on it again (top ${lengthText(top, units)})` } };
      }
    }
  }
  if (state.status === "floating") {
    const gap = state.gapMm ?? 0;
    return {
      rule: "floating-equipment",
      severity: "warning",
      elementIds: [el.id],
      at,
      message: clip(`${name} is ${state.label}`),
      fix: { tool: "bim_set_part_host", hint: clip(`seat ${name} on its host (lower it ${lengthText(gap, units)}), or set its curb`, 120) },
    };
  }
  // Sunk below its host plus curb: the surface rules (buried-equipment) judge it against what is really there.
  if (state.status === "buried") return undefined;
  // Seated with the opening running out past its footprint: a note to check the bearing, not a defect.
  if (state.opening === "partly") {
    return { rule: "floating-equipment", severity: "info", elementIds: [el.id], at, message: clip(`${name} stands partly over an opening in its host ${hostName(ctx.model, el.host)}: check its curb bears on the slab round it`), fix: { tool: "bim_move_elements", hint: clip(`move ${name} so the opening is within its curb`, 120) } };
  }
  return null;
}
