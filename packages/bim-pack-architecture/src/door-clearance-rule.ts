// SPDX-License-Identifier: Apache-2.0
/**
 * Door clearance: a beam, pipe, duct, fitting, accessory, part or floor-standing component inside a door's clear floor.
 * Two zones per door, for doors drawn in this model and doors in a linked architectural model alike:
 *
 * 1. The leaf sweep the plan draws (`doorLeafSweeps`), where the swing can be read: native doors only, since a linked
 *    door's hinge side and swing aren't in the link.
 * 2. The landing on each side of the doorway: the door's width plus an allowance at each jamb, as deep as the code
 *    basis asks from the wall face (36 in. for an exterior door under IRC R311.3 / VRC, 44 in. under IBC 1010.1.5
 *    / VCC, 36 in. under its exception for Groups R-3 and U and within individual R-2 units), or a depth a firm or
 *    project sets. Both sides are checked for every door.
 *
 * The landing screen stops at the lower of the door head or 80 in. The leaf sweep extends to the head.
 * The shallow-projection heuristic cannot establish wall attachment or code compliance. A
 * component keeps no height, so a floor-standing component category on the door's level counts; ceilings, finishes,
 * curtain wall pieces and footings never do. An overhead rolling door (ROLLINGUP) has no landing to check.
 *
 * Severity: a warning (`architecture.door_clearance`); an error under its own rule id
 * (`architecture.exterior_door_landing`) when the door is exterior (IFC IsExternal on the door or its wall; for a
 * linked door, an exterior name or a doorway with a room on one side only) and the element is in its landing. The rule hangs off
 * the element in the way, so an edit to that element re-checks it, and the check's scope radius re-checks elements
 * near a door that moved.
 */
import { elementsOfKind, componentPlanOutline, hostLineOf, linkedPlanFrame, elementLevel, openingBottomOffsetMm, type BimElement, type Opening, type Vec2 } from "@permitzip/bim-kernel";
import { clip, convexHull2, feet, UniformGrid, type BodyRecord, type LinkedRef, type RuleContext, type RuleDef } from "@permitzip/bim-lint";
import { doorLeafSweeps, resolveDoorOperation, type DoorLeafSweep } from "./graphics";
import { valueOf } from "./values";

/** A beam, pipe, duct, part or component in a door's leaf swing or landing: a warning. */
export const DOOR_CLEARANCE_RULE = "architecture.door_clearance";
/** The same in the landing of an exterior door: an error, under its own rule id. */
export const EXTERIOR_DOOR_LANDING_RULE = "architecture.exterior_door_landing";
/** Both rules, as `onlyRules` takes them. */
export const DOOR_CLEARANCE_RULES: readonly string[] = [DOOR_CLEARANCE_RULE, EXTERIOR_DOOR_LANDING_RULE];

/** The code bases a firm or project can pick, and the landing depth each asks for in the direction of travel (in.). */
export const DOOR_LANDING_BASES = {
  "IRC R311.3": { depthIn: 36, cite: "IRC R311.3/VRC" },
  // 2021 IBC 1010.1.5 Landings at doors, as the VCC (2021 IBC as amended) adopts it: at least 44 in. in the direction of travel.
  "IBC 1010.1.5": { depthIn: 44, cite: "2021 IBC 1010.1.5/VCC" },
  // Its exception: in Groups R-3 and U, and within individual units of Group R-2, the landing length need not exceed 36 in.
  // The project picks it for those occupancies; the rule can't tell occupancy or whether a door is inside a unit.
  "IBC 1010.1.5 Exception": { depthIn: 36, cite: "2021 IBC 1010.1.5 Exc. (R-3, U, R-2 unit)/VCC" },
  // Keep saved settings and scripts using the earlier section number at their selected depth.
  "IBC 1010.1.6": { depthIn: 44, cite: "IBC 1010.1.6 (legacy preset)" },
} as const;
export type DoorLandingBasis = keyof typeof DOOR_LANDING_BASES;
const DEFAULT_BASIS: DoorLandingBasis = "IRC R311.3";

const MM_PER_IN = 25.4;
/** Overlap below this is a touch, not an obstruction (a pipe set tight against the landing's edge). */
const TOUCH_MM = 5;
/** What sits within this of the floor's top or lower stands under the floor, not on it. */
const FLOOR_MM = 25;
/** A component's level is the door's level when their floors are this close. */
const LEVEL_MM = 300;
const CELL_MM = 2000;
/** Landing screen height. General egress ceiling height and exceptions require separate review. */
const HEADROOM_MM = 80 * MM_PER_IN;
/** A protruding object may stick out this far from the wall into the path (IBC 1003.3.3)... */
const PROTRUSION_MM = 4 * MM_PER_IN;
/** ...when its leading edge is at least this high (below it a cane finds it, and it stands in the clear floor). */
const PROTRUSION_BOTTOM_MM = 27 * MM_PER_IN;
const EXCLUDED_COMPONENTS = new Set(["ceiling", "floor_finish", "curtain_panel", "mullion", "footing"]);
const EXTERIOR_NAME = /\b(?:exterior|external)\b/i;

type Zone =
  | { readonly kind: "landing"; readonly side: 1 | -1; readonly poly: readonly Vec2[]; readonly centre: Vec2; readonly n: Vec2; readonly face: number }
  | { readonly kind: "swing"; readonly sweep: DoorLeafSweep };

/** One door's zones, native or linked, in model millimetres. */
interface DoorZones {
  readonly doorId: string | null;
  readonly linked: LinkedRef | null;
  readonly label: string;
  /** Level name for the finding (native doors), else null. */
  readonly level: string | null;
  readonly centre: Vec2;
  readonly baseMm: number;
  readonly topMm: number;
  readonly exterior: boolean;
  readonly zones: readonly Zone[];
  readonly min: Vec2;
  readonly max: Vec2;
}

interface DoorIndex {
  readonly doors: readonly DoorZones[];
  readonly cite: string;
  readonly grid: UniformGrid;
}

const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;

/** The landing basis and depth in force: the parameters a firm, project or script set over the defaults. */
export function doorLandingOf(params: Readonly<Record<string, unknown>>): { readonly basis: DoorLandingBasis; readonly depthMm: number; readonly allowanceMm: number; readonly cite: string } {
  const raw = params.code_basis;
  const basis: DoorLandingBasis = typeof raw === "string" && Object.hasOwn(DOOR_LANDING_BASES, raw) ? (raw as DoorLandingBasis) : DEFAULT_BASIS;
  const set = typeof params.landing_depth_in === "number" && params.landing_depth_in > 0 ? params.landing_depth_in : null;
  const depthIn = set ?? DOOR_LANDING_BASES[basis].depthIn;
  const allowanceIn = typeof params.width_allowance_in === "number" && params.width_allowance_in >= 0 ? params.width_allowance_in : 3;
  const cite = set === null ? `${DOOR_LANDING_BASES[basis].cite} ${depthIn} in.` : `${depthIn} in. set (basis ${DOOR_LANDING_BASES[basis].cite})`;
  return { basis, depthMm: depthIn * MM_PER_IN, allowanceMm: allowanceIn * MM_PER_IN, cite };
}

/** A rectangle along `u` (from `a0` to `a1`) and across `n` (from `n0` to `n1`) about `origin`. */
function rect(origin: Vec2, u: Vec2, n: Vec2, a0: number, a1: number, n0: number, n1: number): Vec2[] {
  const pt = (du: number, dn: number): Vec2 => add(add(origin, mul(u, du)), mul(n, dn));
  return [pt(a0, n0), pt(a1, n0), pt(a1, n1), pt(a0, n1)];
}

/** Both sides' landings: the door's width plus the allowance at each jamb, from the wall face out to the depth. */
function landings(centre: Vec2, u: Vec2, face: number, widthMm: number, depthMm: number, allowanceMm: number): Zone[] {
  const half = widthMm / 2 + allowanceMm;
  return ([1, -1] as const).map((side) => {
    const n = { x: -u.y * side, y: u.x * side };
    return { kind: "landing" as const, side, poly: rect(centre, u, n, -half, half, face, face + depthMm), centre, n, face };
  });
}

function boundsOf(points: readonly Vec2[]): { min: Vec2; max: Vec2 } {
  let min = { x: Infinity, y: Infinity };
  let max = { x: -Infinity, y: -Infinity };
  for (const p of points) {
    min = { x: Math.min(min.x, p.x), y: Math.min(min.y, p.y) };
    max = { x: Math.max(max.x, p.x), y: Math.max(max.y, p.y) };
  }
  return { min, max };
}

function zonePoints(z: Zone): Vec2[] {
  if (z.kind === "landing") return [...z.poly];
  const s = z.sweep;
  return [s.hinge, add(s.hinge, mul(s.toward, s.r)), add(s.hinge, mul(s.out, s.r)), add(add(s.hinge, mul(s.toward, s.r)), mul(s.out, s.r))];
}

function isExternal(v: unknown): boolean {
  return v === true || (typeof v === "string" && v.trim().toLowerCase() === "true");
}

function nativeDoor(ctx: RuleContext, door: Opening, depthMm: number, allowanceMm: number): DoorZones | null {
  const elements = ctx.model.elements;
  const host = elements[door.hostId];
  const line = host ? hostLineOf(host, elements) : null;
  if (!line || !(door.width > 0) || !(door.height > 0)) return null;
  const len = Math.hypot(line.end.x - line.start.x, line.end.y - line.start.y);
  if (len === 0) return null;
  const u = { x: (line.end.x - line.start.x) / len, y: (line.end.y - line.start.y) / len };
  const hostLevel = host && elementLevel(elements, host);
  const level = hostLevel?.name ?? ctx.levelNameOf(door);
  const baseMm = (hostLevel?.elevationMm ?? ctx.elevationOfLevel(level) ?? 0) + openingBottomOffsetMm(door, elements);
  const rolling = resolveDoorOperation(door, elements) === "ROLLINGUP";
  const zones: Zone[] = rolling ? [] : [...landings(door.position, u, Math.abs(line.widthMm) / 2, door.width, depthMm, allowanceMm)];
  for (const sweep of doorLeafSweeps(door, elements) ?? []) zones.push({ kind: "swing", sweep });
  if (zones.length === 0) return null;
  const { min, max } = boundsOf(zones.flatMap(zonePoints));
  const exterior = isExternal(valueOf(door, elements, "architecture.is_external")) || (host !== undefined && isExternal(valueOf(host, elements, "architecture.is_external")));
  const mark = door.mark.trim();
  return { doorId: door.id, linked: null, label: mark ? `Door ${mark}` : ctx.name(door.id), level, centre: door.position, baseMm, topMm: baseMm + door.height, exterior, zones, min, max };
}

/** Exterior by name, or a doorway with a room or space on one side and none on the other at the door's floor. */
function linkedExterior(ctx: RuleContext, name: string, centre: Vec2, u: Vec2, face: number, baseMm: number): boolean {
  if (EXTERIOR_NAME.test(name)) return true;
  const z = baseMm + 300;
  const inRoom = (side: 1 | -1): boolean => {
    const p = add(centre, mul({ x: -u.y * side, y: u.x * side }, face + 600));
    return ctx.surfacesAt(p.x, p.y).some((s) => (s.kind === "space" || s.kind === "room") && s.bottom <= z && s.top > z);
  };
  return inRoom(1) !== inRoom(-1);
}

function linkedDoors(ctx: RuleContext, depthMm: number, allowanceMm: number): DoorZones[] {
  const out: DoorZones[] = [];
  for (const model of ctx.linked) {
    for (const el of model.elements) {
      if (el.kind !== "door" && !/^IFCDOOR/i.test(el.ifcClass)) continue;
      if (el.box.length !== 6 || !el.box.every((n) => Number.isFinite(n))) continue;
      const f = linkedPlanFrame(el);
      if (!f) continue;
      const baseMm = el.box[2];
      const topMm = el.box[5];
      if (!(topMm > baseMm)) continue;
      const face = f.thicknessMm / 2;
      const zones = landings(f.center, f.unitDir, face, f.lengthMm, depthMm, allowanceMm);
      const { min, max } = boundsOf(zones.flatMap(zonePoints));
      const name = el.name || el.ifcClass;
      out.push({
        doorId: null,
        linked: { modelId: model.modelId, globalId: el.globalId, name, ifcClass: el.ifcClass },
        label: `Linked door ${JSON.stringify(name.slice(0, 40))}`,
        level: el.storey,
        centre: f.center,
        baseMm,
        topMm: Math.min(topMm, baseMm + HEADROOM_MM),
        exterior: linkedExterior(ctx, name, f.center, f.unitDir, face, baseMm),
        zones,
        min,
        max,
      });
    }
  }
  return out;
}

/** Every door's zones once per check run, bucketed on a plan grid so each element looks only at doors near it. */
function doorIndex(ctx: RuleContext): DoorIndex {
  const { depthMm, allowanceMm, cite } = doorLandingOf(ctx.params);
  return ctx.once(`${DOOR_CLEARANCE_RULE}:${depthMm}:${allowanceMm}:${cite}`, () => {
    const doors: DoorZones[] = [];
    for (const o of elementsOfKind(ctx.model.elements, "opening")) {
      if (o.openingType !== "door") continue;
      const d = nativeDoor(ctx, o, depthMm, allowanceMm);
      if (d) doors.push(d);
    }
    doors.push(...linkedDoors(ctx, depthMm, allowanceMm));
    // Use the shared grid's coarse and oversized buckets rather than
    // allocating every plan cell spanned by a long diagonal.
    const grid = new UniformGrid(CELL_MM);
    grid.beginBulk();
    doors.forEach((d, slot) => grid.insert(slot, { min: { ...d.min, z: d.baseMm }, max: { ...d.max, z: d.topMm } }));
    grid.endBulk();
    return { doors, cite, grid };
  });
}

function doorsNear(ctx: RuleContext, el: BimElement, index: DoorIndex, min: Vec2, max: Vec2, bottom: number, top: number): DoorZones[] {
  return index.grid.query({ min: { ...min, z: bottom }, max: { ...max, z: top } })
    .map((slot) => index.doors[slot]!)
    .filter((door) => door.doorId === null || ctx.coexists(el.id, door.doorId));
}

/** The polygon's part on the kept side of the line through `p` with inward normal `n` (Sutherland-Hodgman). */
function clip1(poly: readonly Vec2[], p: Vec2, n: Vec2): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as Vec2;
    const b = poly[(i + 1) % poly.length] as Vec2;
    const da = dot(sub(a, p), n);
    const db = dot(sub(b, p), n);
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) out.push(add(a, mul(sub(b, a), da / (da - db))));
  }
  return out;
}

function area(poly: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as Vec2;
    const b = poly[(i + 1) % poly.length] as Vec2;
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** The part of a convex outline more than a touch inside the convex landing (counter-clockwise or not), or null. */
function inLanding(outline: readonly Vec2[], landing: readonly Vec2[]): Vec2[] | null {
  const ccw = landing.reduce((s, a, i) => {
    const b = landing[(i + 1) % landing.length] as Vec2;
    return s + (a.x * b.y - b.x * a.y);
  }, 0) > 0 ? 1 : -1;
  let poly: Vec2[] = [...outline];
  for (let i = 0; i < landing.length && poly.length >= 3; i++) {
    const a = landing[i] as Vec2;
    const b = landing[(i + 1) % landing.length] as Vec2;
    const e = sub(b, a);
    const l = Math.hypot(e.x, e.y) || 1;
    const n = { x: (-e.y * ccw) / l, y: (e.x * ccw) / l };
    poly = clip1(poly, add(a, mul(n, TOUCH_MM)), n);
  }
  return poly.length >= 3 && area(poly) > 1 ? poly : null;
}

function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1)));
  const d = sub(p, add(a, mul(ab, t)));
  return Math.hypot(d.x, d.y);
}

/** True when the outline reaches more than a touch into the leaf's quarter disc. */
function inSweep(outline: readonly Vec2[], s: DoorLeafSweep): boolean {
  const q = clip1(clip1(outline, add(s.hinge, mul(s.toward, TOUCH_MM)), s.toward), add(s.hinge, mul(s.out, TOUCH_MM)), s.out);
  if (q.length < 3) return false;
  if (q.some((p) => Math.hypot(p.x - s.hinge.x, p.y - s.hinge.y) < s.r - TOUCH_MM)) return true;
  let near = Infinity;
  for (let i = 0; i < q.length; i++) near = Math.min(near, distToSegment(s.hinge, q[i] as Vec2, q[(i + 1) % q.length] as Vec2));
  return near < s.r - TOUCH_MM;
}

/**
 * The plan outlines of the body's part between two heights: each convex piece cut by the two planes, then seen
 * from above. A chord between two of a convex piece's points stays inside it, so the hull of the points between the
 * planes and the chords' crossings is exactly the cut piece.
 */
function outlinesBetween(body: BodyRecord, zLo: number, zHi: number): Vec2[][] {
  const out: Vec2[][] = [];
  for (const piece of body.pieces()) {
    const pts = piece.points;
    const kept: Vec2[] = [];
    for (const p of pts) if (p.z >= zLo && p.z <= zHi) kept.push({ x: p.x, y: p.y });
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const a = pts[i]!;
        const b = pts[j]!;
        for (const z of [zLo, zHi]) {
          if ((a.z - z) * (b.z - z) >= 0 || a.z === b.z) continue;
          const t = (z - a.z) / (b.z - a.z);
          kept.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        }
      }
    }
    const hull = convexHull2(kept);
    if (hull.length >= 3) out.push(hull);
  }
  return out;
}

/** The element as a person reads it: a component by its type name (lint's name for one is its id), else lint's name. */
function describe(ctx: RuleContext, el: BimElement, max = 36): string {
  const name = (el.kind === "component" ? el.typeName.trim() || el.category : ctx.name(el.id).trim()) || el.kind;
  return JSON.stringify(name.length > max ? `${name.slice(0, max - 1)}…` : name);
}

const PARAMS: NonNullable<RuleDef["params"]> = {
  code_basis: { type: "string", default: DEFAULT_BASIS, options: Object.keys(DOOR_LANDING_BASES), description: "Where the landing depth comes from: IRC R311.3 / VRC (36 in., exterior doors), 2021 IBC 1010.1.5 / VCC (44 in.), or its exception for Groups R-3 and U and within individual R-2 units (36 in.). IBC 1010.1.6 is a legacy 44 in. preset." },
  landing_depth_in: { type: "number", default: 0, unit: "in", min: 0, max: 120, description: "Landing depth from the wall face in the direction of travel; 0 uses the code basis's depth." },
  width_allowance_in: { type: "number", default: 3, unit: "in", min: 0, max: 24, description: "How far the landing extends past each jamb beyond the door's width." },
};

/**
 * One rule of the pair. A finding's id is its rule and elements, never its severity, so the error (an element in an
 * exterior door's landing) has its own rule id: an accepted warning about a door never hides the error it becomes.
 * Each pair of door and element is reported by exactly one of the two.
 */
function doorRule(id: string, exteriorLanding: boolean, title: string): RuleDef {
  return {
    id,
    title,
    version: 2,
    pack: "architecture",
    coordinationGroup: "door_clearance",
    rank: 1296,
    severity: exteriorLanding ? "error" : "warning",
    scope: "element",
    kinds: ["beam", "part", "run_segment", "run_fitting", "component"],
    params: PARAMS,
    limits: `Coordination only. Check adopted code, occupancy and exceptions separately. The 2021 VCC permits 36 in. in Groups R-3 and U and within individual Group R-2 units. These rectangles do not check ADA maneuvering clearances. The landing screen starts 25 mm above the floor and stops at the lower of the head and 80 in. Native swings extend to the head. Linked doors use approximate footprint frames and inferred exterior status, without a swing. Rule parameters code_basis, landing_depth_in and width_allowance_in, the same on ${DOOR_CLEARANCE_RULE} and ${EXTERIOR_DOOR_LANDING_RULE} (checks.rules lists them; checks.doorClearance sets both; checks.clashes takes ruleParams by rule id).`,
    run(ctx, el) {
      for (const hit of doorHits(ctx, el)) if (hit.exteriorLanding === exteriorLanding) emitHit(ctx, el, id, hit);
    },
  };
}

export const doorClearanceRule = doorRule(DOOR_CLEARANCE_RULE, false, "Beam, pipe, duct, part or floor-standing component in a door's leaf swing or landing (IRC R311.3 / IBC 1010.1.5)");
export const exteriorDoorLandingRule = doorRule(EXTERIOR_DOOR_LANDING_RULE, true, "Beam, pipe, duct, part or floor-standing component in an exterior door's landing (IRC R311.3 / IBC 1010.1.5)");

interface DoorHit {
  readonly d: DoorZones;
  readonly cite: string;
  readonly where: string;
  readonly exteriorLanding: boolean;
}

/** Every door whose swing or landing the element stands in, below the head. */
function doorHits(ctx: RuleContext, el: BimElement): DoorHit[] {
  if (el.kind === "component") {
    if (EXCLUDED_COMPONENTS.has(el.category)) return [];
    const outlines = [componentPlanOutline(el)];
    const floor = ctx.elevationOfLevel(ctx.levelNameOf(el));
    const { min, max } = boundsOf(outlines[0]!);
    const index = doorIndex(ctx);
    const near = doorsNear(ctx, el, index, min, max, floor === null ? -Infinity : floor - LEVEL_MM, floor === null ? Infinity : floor + LEVEL_MM).filter((d) =>
      floor === null ? d.level !== null && d.level === ctx.levelNameOf(el) : Math.abs(floor - d.baseMm) <= LEVEL_MM);
    return near.length === 0 ? [] : hitsOf(index, near, null, () => outlines);
  }
  const body = ctx.body(el.id);
  if (!body) return [];
  const index = doorIndex(ctx);
  const near = doorsNear(ctx, el, index, body.box.min, body.box.max, body.box.min.z, body.box.max.z)
    .filter((d) => body.box.min.z < d.topMm && body.box.max.z > d.baseMm + FLOOR_MM);
  return near.length === 0 ? [] : hitsOf(index, near, body.box.min.z, (d, topMm) => outlinesBetween(body, d.baseMm + FLOOR_MM, topMm));
}

/** `bottomMm`: the element's lowest point, or null for a component (which keeps no height, so stands on the floor). */
function hitsOf(index: DoorIndex, doors: readonly DoorZones[], bottomMm: number | null, outlinesFor: (d: DoorZones, topMm: number) => Vec2[][]): DoorHit[] {
  const out: DoorHit[] = [];
  for (const d of doors) {
    // The landing screen stops at the headroom limit. A taller leaf can
    // still strike something above that plane, so sweep its full height.
    const landingTop = Math.min(d.topMm, d.baseMm + HEADROOM_MM);
    const landing = outlinesFor(d, landingTop);
    const swing = landingTop < d.topMm && d.zones.some((z) => z.kind === "swing") ? outlinesFor(d, d.topMm) : landing;
    if (landing.length === 0 && swing.length === 0) continue;
    // Screen shallow objects separately from the physical swing. Attachment is not known here.
    const protrudes = bottomMm !== null && bottomMm >= d.baseMm + PROTRUSION_BOTTOM_MM;
    const inZone = (o: readonly Vec2[], z: Zone): boolean => {
      if (z.kind === "swing") return inSweep(o, z.sweep);
      const part = inLanding(o, z.poly);
      if (!part) return false;
      return !protrudes || Math.max(...part.map((p) => dot(sub(p, z.centre), z.n) - z.face)) > PROTRUSION_MM;
    };
    const hit = (z: Zone): boolean => (z.kind === "landing" ? landing : swing).some((o) => inZone(o, z));
    const landingsHit = d.zones.filter((z) => z.kind === "landing" && hit(z)).length;
    const swingHit = d.zones.some((z) => z.kind === "swing" && hit(z));
    if (landingsHit === 0 && !swingHit) continue;
    const where: string[] = [];
    if (swingHit) where.push("leaf swing");
    if (landingsHit > 0) where.push(landingsHit === 2 ? "landings on both sides" : "landing");
    out.push({ d, cite: index.cite, where: where.join(" and "), exteriorLanding: d.exterior && landingsHit > 0 });
  }
  return out;
}

const MESSAGE_MAX = 160;

function emitHit(ctx: RuleContext, el: BimElement, rule: string, { d, cite, where }: DoorHit): void {
  const head = `${d.label}${d.exterior ? " (exterior)" : ""}: `;
  const tail = ` is in its ${where} below the head (clear floor: ${cite})`;
  // Shorten the element's name, not the citation, so the code basis survives the message limit.
  let room = 36;
  let name = describe(ctx, el, room);
  while (room > 12 && head.length + name.length + tail.length > MESSAGE_MAX) name = describe(ctx, el, --room);
  const message = `${head}${name}${tail}`;
  ctx.emit({
    rule,
    severity: rule === EXTERIOR_DOOR_LANDING_RULE ? "error" : "warning",
    elementIds: d.doorId ? [d.doorId, el.id] : [el.id],
    ...(d.linked ? { linked: [d.linked] } : {}),
    at: { level: d.level ?? ctx.levelNameOf(el), x_ft: feet(d.centre.x, 5), y_ft: feet(d.centre.y, 5), z_ft: feet(d.baseMm, 5) },
    message: clip(message, MESSAGE_MAX),
    fix: { tool: "ctx.edit", hint: el.kind === "beam" ? "Coordinate framing and supports with the structural designer to clear the doorway. Do not field-cut the beam." : "Move it out of the door's swing and landing, or above the door head." },
  });
}
