import { elementTypeValue, openingSillMm, hostLineOf, wallBaseAtMm, elementLevel, OPENING_KEEP_OUT_RULE, type DerivedZoneRuleDef, type DerivedZoneRegion, type ModelState, type Opening, type Vec2 } from "@permitzip/bim-kernel";

/** Fixed keep-out dimensions used by classes that define space around an opening. Values are millimetres. */
export const OPENING_KEEP_OUT_KEYS = {
  headroom: "architecture.keep_out_headroom_mm",
  backroom: "architecture.keep_out_backroom_mm",
  sideroomLeft: "architecture.keep_out_sideroom_left_mm",
  sideroomRight: "architecture.keep_out_sideroom_right_mm",
  operatorService: "architecture.keep_out_operator_service_mm",
  operatorSide: "architecture.keep_out_operator_side",
} as const;

/**
 * A fixed rectangular zone, in world plan coordinates and world elevations.
 *
 * Door-trade convention: headroom is measured from the top of the opening up to the lowest
 * obstruction, over the whole track run (the opening plus both siderooms, from the inside wall
 * face back to the end of the horizontal tracks, which is the backroom). Backroom is therefore the
 * depth of the overhead zone, not a zone of its own: an overhead door does not use the floor in
 * front of the opening. Siderooms run from the floor to the head beside each jamb.
 */
/** How far a sideroom zone reaches into the building from the wall face: vertical tracks, jamb brackets and springs, with margin. */
const SIDEROOM_DEPTH_MM = 600;

function positiveValue(model: ModelState, opening: Opening, key: string): number | null {
  const value = elementTypeValue(model.elements, opening, key);
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/** Resolve a typed opening's fixed keep-out zones to world coordinates. */
function regions(model: ModelState, opening: Opening): DerivedZoneRegion[] {
  if (opening.openingType !== "door") return [];
  const headroom = positiveValue(model, opening, OPENING_KEEP_OUT_KEYS.headroom);
  const backroom = positiveValue(model, opening, OPENING_KEEP_OUT_KEYS.backroom);
  const left = positiveValue(model, opening, OPENING_KEEP_OUT_KEYS.sideroomLeft);
  const right = positiveValue(model, opening, OPENING_KEEP_OUT_KEYS.sideroomRight);
  const operatorDepth = positiveValue(model, opening, OPENING_KEEP_OUT_KEYS.operatorService);

  const host = model.elements[opening.hostId];
  if (host?.kind !== "wall") return [];
  const line = hostLineOf(host, model.elements);
  if (!line) return [];
  const dx = line.end.x - line.start.x;
  const dy = line.end.y - line.start.y;
  const length = Math.hypot(dx, dy);
  if (length <= 0 || opening.width <= 0 || opening.height <= 0) return [];
  const u = { x: dx / length, y: dy / length };
  const rawSide = opening.values?.["host.side"];
  const side = rawSide === -1 ? -1 : 1;
  const n = { x: -u.y * side, y: u.x * side };
  const wallDepth = Math.max(0, line.widthMm) / 2;
  const center = opening.offset;
  const a = center - opening.width / 2;
  const b = center + opening.width / 2;
  const sill = openingSillMm(opening, model.elements);
  const hostBase = wallBaseAtMm(host, center);
  const level = elementLevel(model.elements, host);
  if (!level) return [];
  const bottomMm = level.elevationMm + hostBase + sill;
  const topMm = bottomMm + opening.height;
  const point = (along: number, depth: number): Vec2 => ({
    x: line.start.x + u.x * along + n.x * depth,
    y: line.start.y + u.y * along + n.y * depth,
  });
  const zone = (
    id: string,
    name: string,
    s0: number,
    s1: number,
    d0: number,
    d1: number,
    z0: number,
    z1: number,
  ): DerivedZoneRegion => ({
    hostId: opening.id, rule: OPENING_KEEP_OUT_RULE, clearanceId: id, cite: null,
    levelId: level.id, floorMm: bottomMm,
    centre: point((s0 + s1) / 2, (d0 + d1) / 2),
    name,
    outline: side > 0
      ? [point(s0, d0), point(s1, d0), point(s1, d1), point(s0, d1)]
      : [point(s0, d0), point(s0, d1), point(s1, d1), point(s1, d0)],
    bottomMm: z0,
    topMm: z1,
  });

  const operatorSide = elementTypeValue(model.elements, opening, OPENING_KEEP_OUT_KEYS.operatorSide) === "left" ? "left" : "right";
  const zones: DerivedZoneRegion[] = [];
  const s0 = a - (left ?? 0);
  const s1 = b + (right ?? 0);
  if (headroom !== null) zones.push(zone("headroom", "Headroom", s0, s1, wallDepth, wallDepth + (backroom ?? SIDEROOM_DEPTH_MM), topMm, topMm + headroom));
  if (left !== null) zones.push(zone("sideroom-left", "Left sideroom", s0, a, wallDepth, wallDepth + SIDEROOM_DEPTH_MM, bottomMm, topMm));
  if (right !== null) zones.push(zone("sideroom-right", "Right sideroom", b, s1, wallDepth, wallDepth + SIDEROOM_DEPTH_MM, bottomMm, topMm));
  if (operatorDepth !== null) {
    // Beyond the sideroom on the operator side, so the track zone and the service zone do not overlap.
    const serviceStart = operatorSide === "left" ? s0 - operatorDepth : s1;
    const serviceEnd = operatorSide === "left" ? s0 : s1 + operatorDepth;
    zones.push(zone("operator-service", "Operator service", serviceStart, serviceEnd, wallDepth, wallDepth + operatorDepth, bottomMm, topMm));
  }
  return zones;
}

export const OPENING_KEEP_OUT: DerivedZoneRuleDef = {
  id: OPENING_KEEP_OUT_RULE,
  label: "Opening keep-out",
  ifcPredefinedType: "RESERVATION",
  derive: (model, el) => el.kind === "opening" ? regions(model, el) : [],
};
