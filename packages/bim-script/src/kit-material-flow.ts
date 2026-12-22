import { isReadonlyArray, canonicalJson, clipPolygonToPieces, decomposePolygonConvex, isPlaced, levelOf,
  partFootprint, pointInPolygon, serviceHasMember, sha256HexOf, signedPolygonArea, spaceOutlines, type BimElement, type ModelState, type Vec2 } from "@permitzip/bim-kernel";
import { type Measure } from "@permitzip/bim-units";
import { ScriptRunError, type ScriptContext } from "./context";
import { handoffValue, savedHandoff, type HandoffSnapshot, type HandoffValue } from "./handoff-evidence";

type Stage = "receiving" | "storage" | "processing" | "dispatch";
type Point = { readonly x: HandoffValue<"length">; readonly y: HandoffValue<"length"> };
type MeasuredPoint = { readonly x: Measure; readonly y: Measure };
export interface MaterialFlowZone {
  readonly id: string;
  readonly role: Stage;
  readonly spaceId: string;
  readonly label: string;
}
export interface MaterialFlowRoute {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  /** Explicit same-level path in model plan. No routing or clearance is inferred. */
  readonly path: readonly MeasuredPoint[];
  readonly requiresSharedBoundary?: boolean;
}
export interface MaterialFlowEquipment {
  readonly partId: string;
  readonly zoneId: string;
  readonly expectedConnections?: readonly { readonly connector: string; readonly kind: "run" | "service"; readonly elementId: string }[];
}
export interface MaterialFlowFootprints {
  readonly schema: "material-flow-footprints/1";
  readonly snapshot: HandoffSnapshot;
  readonly layoutFingerprint: string;
  readonly zones: readonly { readonly id: string; readonly stamp: string | null }[];
  readonly equipment: readonly { readonly id: string; readonly stamp: string | null }[];
}
export interface MaterialFlowSpec {
  readonly expected?: HandoffSnapshot;
  readonly zones: readonly MaterialFlowZone[];
  readonly routes: readonly MaterialFlowRoute[];
  readonly equipment: readonly MaterialFlowEquipment[];
  /** A footprint receipt kept by the caller from an earlier saved model read. */
  readonly previous?: MaterialFlowFootprints;
}
type Polygon = readonly Vec2[];
type Region = { readonly outline: Polygon; readonly holes: readonly Polygon[] };
type ZoneEvidence = { readonly levelId: string; readonly regions: readonly Region[]; readonly stamp: string };
type Change = "changed" | "unchanged" | "unresolved";
type RouteEvidence = "endpoints_in_named_zones" | "endpoint_outside_zone" | "different_levels" | "required_boundary_missing" | "unresolved";
type EquipmentLocation = "within_named_zone" | "not_within_named_zone" | "other_level" | "unresolved";
type ServiceState = "matched" | "connection_differs" | "not_connected" | "unresolved";

export interface MaterialFlowReport {
  readonly schema: "material-flow-layout/1";
  readonly purpose: "layout_coordination_only";
  readonly snapshot: HandoffSnapshot;
  readonly zones: readonly (MaterialFlowZone & {
    readonly state: "read" | "unresolved";
    readonly levelId: string | null;
    readonly regions: readonly { readonly outline: readonly Point[]; readonly holes: readonly (readonly Point[])[] }[];
    readonly changed: Change | null;
  })[];
  readonly routes: readonly {
    readonly id: string; readonly from: string; readonly to: string;
    readonly state: RouteEvidence; readonly sharedBoundary: boolean | null;
    readonly path: readonly Point[]; readonly declaredPlanLength: HandoffValue<"length">;
    readonly reviewBecauseZonesChanged: readonly string[];
  }[];
  readonly equipment: readonly {
    readonly partId: string; readonly zoneId: string; readonly footprint: readonly Point[];
    readonly levelId: string | null; readonly location: EquipmentLocation; readonly changed: Change | null;
    readonly reviewBecauseZoneChanged: boolean;
    readonly services: readonly { readonly connector: string; readonly kind: "run" | "service"; readonly elementId: string; readonly state: ServiceState }[];
  }[];
  readonly comparison: { readonly state: "not_requested" | "compared_supplied_receipt" | "receipt_mismatch"; readonly previous: HandoffSnapshot | null };
  readonly footprints: MaterialFlowFootprints;
}

const MAX_ZONES = 12;
const MAX_ROUTES = 20;
const MAX_EQUIPMENT = 20;
const MAX_REGIONS = 8;
const mm = (value: number): HandoffValue<"length"> => ({ kind: "length", unit: "mm", value });
const display = (outline: Polygon): Point[] => outline.map((p) => ({ x: mm(p.x), y: mm(p.y) }));
const stamp = (value: unknown) => `sha256:${sha256HexOf(canonicalJson(value))}`;
const stampValid = (value: unknown): value is string => typeof value === "string" && /^sha256:[a-f0-9]{64}$/.test(value);
const text = (value: string) => typeof value === "string" && !!value.trim() && value.length <= 160;
const distinct = (ids: readonly string[]) => ids.every(text) && new Set(ids).size === ids.length;
const geometryTolMm = 0.1;

function normalized(polygon: Polygon): Polygon | null {
  if (polygon.length < 3 || polygon.length > 64 || polygon.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) return null;
  const signed = signedPolygonArea(polygon);
  if (!Number.isFinite(signed) || Math.abs(signed) < 1 || !decomposePolygonConvex(polygon).length) return null;
  const ccw = signed > 0 ? polygon : [...polygon].reverse();
  const first = ccw.reduce((best, p, i) => p.x < ccw[best]!.x || (p.x === ccw[best]!.x && p.y < ccw[best]!.y) ? i : best, 0);
  return [...ccw.slice(first), ...ccw.slice(0, first)];
}

const sortShapes = <T>(items: readonly T[]): T[] => items.map((item) => ({ item, key: canonicalJson(item) }))
  .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0).map(({ item }) => item);

function readZone(model: ModelState, id: string): ZoneEvidence | null {
  const elements = model.elements, el = elements[id];
  if (el?.kind !== "space" && el?.kind !== "room") return null;
  const level = levelOf(elements, el);
  if (!level || !Number.isFinite(level.elevationMm)) return null;
  if (el.kind === "space" && (el.bounds.kind === "none" || (el.bounds.kind === "bounded" && el.bounds.open))) return null;
  const region = (outer: Polygon, holes: readonly Polygon[] = []): Region | null => {
    const outline = normalized(outer);
    if (!outline || holes.length > MAX_REGIONS) return null;
    const inner = holes.map(normalized);
    return inner.every((polygon) => polygon !== null) ? { outline, holes: sortShapes(inner) } : null;
  };
  const roomRegion = (room: Extract<BimElement, { kind: "room" }>): Region | null =>
    region(room.outline, room.placement?.kind === "area" ? room.placement.holes : undefined);
  let candidates: (Region | null)[];
  if (el.kind === "room") candidates = [roomRegion(el)];
  else if (el.bounds.kind === "rooms") {
    if (el.bounds.roomIds.length > MAX_REGIONS) return null;
    candidates = el.bounds.roomIds.map((roomId) => {
      const room = elements[roomId];
      return room?.kind === "room" && levelOf(elements, room)?.id === level.id ? roomRegion(room) : null;
    });
  } else candidates = spaceOutlines(elements, el).map((outline) => region(outline));
  if (!candidates.length || !candidates.every((candidate) => candidate !== null)) return null;
  const regions = sortShapes(candidates);
  return { levelId: level.id, regions, stamp: stamp([level.id, level.elevationMm, regions]) };
}

function boundaryShared(left: ZoneEvidence, right: ZoneEvidence): boolean {
  const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
  const edge = (poly: Polygon): [Vec2, Vec2][] => poly.map((p, i) => [p, poly[(i + 1) % poly.length]!]);
  const rightEdges = right.regions.flatMap(({ outline }) => edge(outline));
  return left.regions.some(({ outline }) => edge(outline).some(([a, b]) => {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length <= geometryTolMm) return false;
    const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    return rightEdges.some(([c, d]) => {
      const c0 = { x: c.x - a.x, y: c.y - a.y }, d0 = { x: d.x - a.x, y: d.y - a.y };
      if (Math.abs(dot(c0, { x: -u.y, y: u.x })) > geometryTolMm || Math.abs(dot(d0, { x: -u.y, y: u.x })) > geometryTolMm) return false;
      const start = dot(c0, u), end = dot(d0, u);
      // Both exterior loops are counter-clockwise. Opposed edges indicate neighboring interiors rather than coincident footprints.
      return start - end > geometryTolMm && Math.min(length, start) - Math.max(0, end) > geometryTolMm;
    });
  }));
}

const hasPoint = ({ regions }: ZoneEvidence, p: Vec2) => regions.some(({ outline, holes }) =>
  pointInPolygon(p, outline) && !holes.some((hole) => pointInPolygon(p, hole)));
const areaMm2 = (polygon: Polygon) => Math.abs(signedPolygonArea(polygon));
function containsFootprint({ regions }: ZoneEvidence, footprint: Polygon): boolean {
  const overlap = (outline: Polygon) => clipPolygonToPieces(footprint, decomposePolygonConvex(outline)).reduce((acc, p) => acc + areaMm2(p), 0);
  // Never sum overlapping room regions. A placement straddling several outlines stays for review.
  return regions.some(({ outline, holes }) => overlap(outline) - holes.reduce((sum, hole) => sum + overlap(hole), 0) >= areaMm2(footprint) - 0.01);
}

function connection(model: ModelState, part: Extract<BimElement, { kind: "part" }> | null, expected: NonNullable<MaterialFlowEquipment["expectedConnections"]>[number]): ServiceState {
  if (!part) return "unresolved";
  const { connector, elementId } = expected;
  const def = model.elements[part.typeId];
  if (def?.kind !== "part_type" || !def.definition.connectors.some((c) => c.id === connector)) return "unresolved";
  const actual = expected.kind === "service" ? part.served?.[connector] : part.links?.[connector]?.elementId;
  if (!actual) return "not_connected";
  if (actual !== elementId) return "connection_differs";
  const other = model.elements[actual];
  if (expected.kind === "service") return other?.kind === "service_link" && serviceHasMember(other, part.id, connector) ? "matched" : "unresolved";
  const opposite = part.links?.[connector]?.port;
  const back = other?.kind === "run_segment" && (opposite === "start" || opposite === "end") ? other.links?.[opposite]
    : other?.kind === "run_fitting" && isReadonlyArray(other.ports) ? other.ports.find((port) => port.id === opposite)?.link : undefined;
  return back?.elementId === part.id && back.port === connector ? "matched" : "unresolved";
}

function point(p: MeasuredPoint, routeId: string): Vec2 {
  const x = handoffValue(p.x, "length", "mm"), y = handoffValue(p.y, "length", "mm");
  if (!x || !y || Math.abs(x.value) > 1e9 || Math.abs(y.value) > 1e9) throw new ScriptRunError(`Give route "${routeId}" a finite model plan point with length units.`);
  return { x: x.value, y: y.value };
}

/** Review declared handling stages and routes against the saved plan. No process or routing design. */
export function materialFlow(ctx: ScriptContext, spec: MaterialFlowSpec): MaterialFlowReport {
  const roles = new Set(["receiving", "storage", "processing", "dispatch"]);
  if (!spec.zones.length || spec.zones.length > MAX_ZONES || spec.routes.length > MAX_ROUTES || spec.equipment.length > MAX_EQUIPMENT ||
    !distinct(spec.zones.map((z) => z.id)) || !distinct(spec.routes.map((r) => r.id)) || !distinct(spec.equipment.map((e) => e.partId))) {
    throw new ScriptRunError(`Give each zone, route and equipment item a distinct ID. Use up to ${MAX_ZONES} zones, ${MAX_ROUTES} routes and ${MAX_EQUIPMENT} equipment items.`);
  }
  const ids = new Set(spec.zones.map((z) => z.id));
  if (spec.zones.some((z) => !roles.has(z.role) || !text(z.spaceId) || !text(z.label)) ||
    spec.routes.some((r) => r.from === r.to || !ids.has(r.from) || !ids.has(r.to) || r.path.length < 2 || r.path.length > 16) ||
    spec.equipment.some((e) => !ids.has(e.zoneId) || (e.expectedConnections?.length ?? 0) > 6 ||
      !distinct((e.expectedConnections ?? []).map((s) => `${s.kind}:${s.connector}`)) || (e.expectedConnections ?? []).some((s) => !text(s.connector) || !text(s.elementId) || (s.kind !== "run" && s.kind !== "service")))) {
    throw new ScriptRunError("Give each route two different named stages and 2–16 plan points. Give each equipment item a named stage and exact, distinct service connections.");
  }
  const paths = spec.routes.map((r) => ({ ...r, path: r.path.map((p) => point(p, r.id)) }));
  const layoutFingerprint = stamp([sortShapes(spec.zones), sortShapes(paths), sortShapes(spec.equipment)]);
  return savedHandoff(ctx, "building.materialFlow", spec.expected, (model) => {
    const snapshot = { modelId: model.modelId, revision: model.revision };
    const previous = spec.previous;
    const usable = previous?.schema === "material-flow-footprints/1" && previous.layoutFingerprint === layoutFingerprint &&
      previous.snapshot?.modelId === model.modelId && Number.isSafeInteger(previous.snapshot.revision) && previous.snapshot.revision >= 0 && previous.snapshot.revision < model.revision &&
      isReadonlyArray(previous.zones) && isReadonlyArray(previous.equipment) &&
      previous.zones.length === spec.zones.length && previous.equipment.length === spec.equipment.length &&
      distinct(previous.zones.map((z) => z.id)) && distinct(previous.equipment.map((e) => e.id)) &&
      previous.zones.every((z) => ids.has(z.id) && (z.stamp === null || stampValid(z.stamp))) &&
      previous.equipment.every((e) => spec.equipment.some((s) => s.partId === e.id) && (e.stamp === null || stampValid(e.stamp)));
    const compare = (old: string | null | undefined, now: string | null): Change | null => !usable ? null : old && now ? old === now ? "unchanged" : "changed" : "unresolved";
    const geometry = new Map(spec.zones.map((z) => [z.id, readZone(model, z.spaceId)]));
    const zoneStamps = spec.zones.map((z) => ({ id: z.id, stamp: geometry.get(z.id)?.stamp ?? null }));
    const zones: MaterialFlowReport["zones"] = spec.zones.map((z, i) => {
      const info = geometry.get(z.id) ?? null;
      return { ...z, state: info ? "read" : "unresolved", levelId: info?.levelId ?? null,
        regions: (info?.regions ?? []).map(({ outline, holes }) => ({ outline: display(outline), holes: holes.map(display) })),
        changed: compare(usable ? previous.zones.find((old) => old.id === z.id)?.stamp : undefined, zoneStamps[i]!.stamp) };
    });
    const changedZones = new Set(zones.filter((z) => z.changed === "changed").map(({ id }) => id));
    const routes: MaterialFlowReport["routes"] = paths.map(({ id, from, to, path, requiresSharedBoundary }) => {
      const a = geometry.get(from), b = geometry.get(to);
      const sharedBoundary = a && b ? a.levelId === b.levelId && boundaryShared(a, b) : null;
      const state: RouteEvidence = !a || !b ? "unresolved" : a.levelId !== b.levelId ? "different_levels" :
        !hasPoint(a, path[0]!) || !hasPoint(b, path[path.length - 1]!) ? "endpoint_outside_zone" :
        requiresSharedBoundary && !sharedBoundary ? "required_boundary_missing" : "endpoints_in_named_zones";
      const length = path.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - path[i]!.x, p.y - path[i]!.y), 0);
      return { id, from, to, state, sharedBoundary, path: display(path), declaredPlanLength: mm(length), reviewBecauseZonesChanged: [from, to].filter((z) => changedZones.has(z)) };
    });
    const equipmentStamps: { id: string; stamp: string | null }[] = [];
    const equipment: MaterialFlowReport["equipment"] = spec.equipment.map(({ partId, zoneId, expectedConnections }) => {
      const el = model.elements[partId], part = el?.kind === "part" && isPlaced(el) ? el : null;
      const level = part ? model.elements[part.levelId] : undefined, type = part ? model.elements[part.typeId] : undefined;
      let poly: Polygon | null = null;
      if (part && type?.kind === "part_type") {
        try { poly = normalized(partFootprint(type, part)); } catch { /* Model remains readable without the malformed part geometry. */ }
      }
      const zone = geometry.get(zoneId), partLevel = level?.kind === "level" ? level.id : null;
      const location: EquipmentLocation = !zone || !poly || !partLevel ? "unresolved" : partLevel !== zone.levelId ? "other_level" :
        containsFootprint(zone, poly) ? "within_named_zone" : "not_within_named_zone";
      const services = (expectedConnections ?? []).map((ref) => ({ ...ref, state: connection(model, part, ref) }));
      const versioned = part && partLevel && poly ? stamp([partLevel, level?.kind === "level" ? level.elevationMm : null, part.offsetMm, poly]) : null;
      equipmentStamps.push({ id: partId, stamp: versioned });
      return { partId, zoneId, footprint: display(poly ?? []), levelId: partLevel, location, services,
        changed: compare(usable ? previous.equipment.find((old) => old.id === partId)?.stamp : undefined, versioned), reviewBecauseZoneChanged: changedZones.has(zoneId) };
    });
    return { schema: "material-flow-layout/1", purpose: "layout_coordination_only", snapshot, zones, routes, equipment,
      comparison: { state: !previous ? "not_requested" : usable ? "compared_supplied_receipt" : "receipt_mismatch", previous: previous?.snapshot ?? null },
      footprints: { schema: "material-flow-footprints/1", snapshot, layoutFingerprint, zones: zoneStamps, equipment: equipmentStamps } };
  });
}
