import { localBounds, paramValue, partClearances, partSweep, placeClearance, resolveClearances, resolveDim, resolveGeometry, resolvePositionEnvelopes, type Dim, type ModelState, type PartInstance, type PlacedClearance } from "@permitzip/bim-kernel";
import { unionAabb, type Aabb } from "./geometry/convex";
import { openingKeepOutZones, type Opening } from "@permitzip/bim-kernel";

/**
 * Where a part's clearance zones reach, for finding the owners an edit can
 * touch far from their parked body (a deep service zone, a travel's sweep).
 * The clearance rule and the index both read the swept enclosure from here,
 * so the zone the rule tests and the box the index files never drift apart.
 */

/**
 * Zone heights follow the owner's level, host and floor, which can change without the part: the index leaves height
 * open, so a stale height can't hide an owner (P11 C1, C2).
 */
// Known cost: owners stacked at one plan spot all rerun for an edit that meets any of their zones (12 storeys: 12
// owners rerun for one duct edit, in both runs of the block). A real z range would need refiling hosted parts when
// their host's top changes.
const OPEN_Z = 1e12;

type SweepRun = ReturnType<typeof partSweep>;

/** True when the sweep bounds its travel: a certified sweep, or an uncertified one with a proven reach. */
export function sweepHasReach(result: SweepRun): boolean {
  return !("refusedAt" in result) && (!result.uncertified || result.reach !== undefined);
}

/** The space a travel's clearance check covers: the proven reach when the sampled box is uncertified, else the box. */
export function sweptEnclosure(zone: PlacedClearance | undefined, part: PartInstance, baseMm: number): PlacedClearance | undefined {
  return zone?.reach ? placeClearance({ ...zone, ...zone.reach }, part, baseMm, baseMm) : zone;
}

/**
 * The element rules that test a part's clearance zones (rules/packs/spatial.ts): the engine reruns them on every
 * owner whose filed reach meets an edited obstacle. dedicated-space-intrusion reads the zones that
 * clearance-intrusion skips (`excludes: "foreign_systems"`); both come from partClearances, so one box covers both.
 */
export const REACH_ZONE_RULES: ReadonlySet<string> = new Set(["clearance-intrusion", "dedicated-space-intrusion"]);

export interface ClearanceReach {
  /** Plan box holding every zone the clearance rule tests for the part, with height left open. Null: none to file. */
  readonly box: Aabb | null;
  /** A travel with no proven reach or no usable enclosure. The rule warns about it on every run, so every obstacle edit reruns it. */
  readonly unbounded: boolean;
}

function planBox(z: Pick<PlacedClearance, "corners">, growX = 0, growY = 0): Aabb {
  const xs = z.corners.map((c) => c.x);
  const ys = z.corners.map((c) => c.y);
  return {
    min: { x: Math.min(...xs) - growX, y: Math.min(...ys) - growY, z: -OPEN_Z },
    max: { x: Math.max(...xs) + growX, y: Math.max(...ys) + growY, z: OPEN_Z },
  };
}

function addBox(box: Aabb | null, next: Aabb): Aabb {
  return box ? unionAabb(box, next) : next;
}

/**
 * A side zone without a set offset slides along the face to clear nearby walls
 * (kernel `autoShiftClearanceForWalls`), by less than its own width. The index
 * files the zone unshifted, widened by that width along the face: it covers
 * every shift any wall can cause, so filing reads no wall, and a wall edit
 * that doesn't refile the part can't move the zone out of its box.
 */
function wallShiftGrowth(z: PlacedClearance, part: PartInstance): { x: number; y: number } {
  if (part.clearances?.[z.id]?.offset !== undefined) return { x: 0, y: 0 };
  const [c0, c1, , c3] = z.corners;
  const along = z.face === "left" || z.face === "right" ? c1 : z.face === "front" || z.face === "back" ? c3 : null;
  if (!along) return { x: 0, y: 0 };
  return { x: Math.abs(along.x - c0.x), y: Math.abs(along.y - c0.y) };
}

/** What zoneSolid (rules/packs/spatial.ts) turns down at zero tolerance: the rule then warns instead of testing. */
function degenerate(z: PlacedClearance): boolean {
  const [c0, c1, , c3] = z.corners;
  return Math.hypot(c1.x - c0.x, c1.y - c0.y) <= 0 || Math.hypot(c3.x - c0.x, c3.y - c0.y) <= 0 || z.topMm <= z.bottomMm;
}

/**
 * The zones partClearances places, before any wall shift, at height zero (the index leaves height open): the
 * clearance zones, which a wall can shift, apart from the position envelopes and travel sweeps, which never shift.
 */
function unshiftedZones(model: ModelState, part: PartInstance, sweeps: boolean): { readonly clearances: PlacedClearance[]; readonly fixed: PlacedClearance[] } {
  const type = model.elements[part.typeId];
  if (type?.kind !== "part_type") return { clearances: [], fixed: [] };
  const def = type.definition;
  const box = localBounds(resolveGeometry(def, part.values));
  const dim = (d: Dim) => resolveDim(def, part.values, d);
  const place = (z: Parameters<typeof placeClearance>[0]) => placeClearance(z, part, 0, 0);
  return {
    clearances: resolveClearances(def.clearances, part.clearances, box, dim).map(place),
    fixed: [
      ...resolvePositionEnvelopes(def.positions, part.positionId, box, dim, (name) => paramValue(def, part.values, name)).map(place),
      ...(sweeps ? partClearances(model, part, "swept") : []),
    ],
  };
}

/** Null when the part has no clearance zone and no travel (most parts): the rule has nothing to test far from its body. */
export function clearanceReach(elements: ModelState["elements"], part: PartInstance | Opening): ClearanceReach | null {
  if (part.kind === "opening") {
    let box: Aabb | null = null;
    for (const zone of openingKeepOutZones({ elements } as ModelState, part)) box = addBox(box, planBox(zone));
    return box ? { box, unbounded: false } : null;
  }
  if (part.planned !== undefined) return null;
  // Zones and sweeps read only the part, its type and its level; the units only word a sweep's refusal (kernel partSweep).
  const model = { elements } as ModelState;
  const type = elements[part.typeId];
  if (type?.kind !== "part_type") return null;
  const def = type.definition;
  const positions = def.positions ?? [];
  const travels = positions.filter((p) => p.role === "travel" && p.sweep);
  if (!def.clearances?.length && !part.clearances && travels.length === 0 && !positions.some((p) => p.envelopes?.length)) return null;
  let zones: ReturnType<typeof unshiftedZones>;
  try {
    zones = unshiftedZones(model, part, travels.length > 0);
  } catch {
    // not skipped: a part whose zones can't be worked out here is rechecked on every obstacle edit, as the rule decides.
    return { box: null, unbounded: true };
  }
  let box: Aabb | null = null;
  let unbounded = false;
  const swept = new Set<string>();
  for (const position of travels) {
    if (!position.sweep) continue;
    const id = `${position.id}.swept`;
    swept.add(id);
    const enclosure = sweptEnclosure(zones.fixed.find((z) => z.id === id), part, 0);
    if (!sweepHasReach(partSweep(def, part.values, position.sweep, "fine")) || !enclosure || degenerate(enclosure)) unbounded = true;
    if (enclosure) box = addBox(box, planBox(enclosure));
  }
  for (const zone of zones.clearances) {
    const grow = wallShiftGrowth(zone, part);
    box = addBox(box, planBox(zone, grow.x, grow.y));
  }
  for (const zone of zones.fixed) if (!swept.has(zone.id)) box = addBox(box, planBox(zone));
  return box || unbounded ? { box, unbounded } : null;
}
