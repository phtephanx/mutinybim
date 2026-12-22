// SPDX-License-Identifier: Apache-2.0

import {
  lengthText,
  signedPolygonArea,
  uncoveredPolygonPieces,
  unitSystemOf,
  type AnalyticalSurface,
  type ElementId,
  type ModelAnalyticalBoundaries,
  type ModelState,
  type Space,
  type SpaceAnalyticalBoundaries,
  type Vec3,
} from "@permitzip/bim-kernel";
import { RETURN_AIR_PATH_PARAM, sharedReturnReview } from "../internal-loads";

/**
 * A ceiling return plenum: a space with the role `"plenum"`, drawn on a level at
 * the ceiling height above the rooms it serves. It is an EnergyPlus zone with
 * no thermostat, people or ventilation, and the rooms' return air passes
 * through it (`AirLoopHVAC:ReturnPlenum`), so the unit sees the return air
 * after it has picked up the roof's and the lights' heat.
 *
 * A plenum usually covers several rooms, and an EnergyPlus surface has one
 * neighbor. So the plenum's floor is written as the rooms' own ceilings seen
 * from above, one per room, and heat crosses each room's ceiling. Under an
 * upper storey its top is the floors above, one per room, the same way.
 *
 * Its sides carry the walls below upward. Over an outside wall the side takes
 * that wall's assembly. Over a partition it faces the void beyond, not the
 * outdoors, and no heat is taken to cross it.
 */

/** Plenum floor or top with no room at it is reported above this share. The walls between and around the rooms take up about 5 %. */
const REPORTED_UNCOVERED_SHARE = 0.1;
/** The largest gap between a room's ceiling and the plenum's floor that still counts as the same ceiling, mm. */
const SAME_CEILING_MM = 50;

/** How far a plenum's wall may sit from the room wall it continues, mm: its outline may follow either face. */
const SAME_WALL_MM = 600;

const round1 = (v: number): number => Math.round(v * 10) / 10;
const label = (s: SpaceAnalyticalBoundaries): string => `${s.spaceNumber} ${s.spaceName}`.trim() || s.spaceId;

export interface ReturnPlenumInput {
  readonly plenumSpaceId: ElementId;
  readonly zoneName: string;
  readonly label: string;
  /** The rooms under it. */
  readonly roomSpaceIds: readonly ElementId[];
}

export interface PlenumGeometry {
  /** The model's boundaries with each plenum's sides rewritten, and the totals to match. */
  readonly boundaries: ModelAnalyticalBoundaries;
  /** Rooms whose ceiling meets the plenum floor, before ducted-return overrides. */
  readonly roomsUnder: ReadonlyMap<ElementId, readonly ElementId[]>;
  readonly warnings: readonly string[];
}

/** The same face seen from the plenum: a room's ceiling is the plenum's floor, the floor above is its top. */
function mirrored(s: AnalyticalSurface, plenumSpaceId: ElementId, roomSpaceId: ElementId): AnalyticalSurface {
  const category = s.category === "ceiling" ? "floor_interior" : "ceiling";
  return {
    ...s,
    id: `${plenumSpaceId}:${category}:${s.id}`,
    spaceId: plenumSpaceId,
    category,
    adjacency: { kind: "surface", adjacentSpaceId: roomSpaceId },
    verticesMm: [...s.verticesMm].reverse(),
    normal: [-s.normal[0], -s.normal[1], -s.normal[2]],
    tiltDeg: 180 - s.tiltDeg,
    subSurfaces: [],
  };
}

/** A ceiling under a plenum is the ceiling, not the roof or slab above both. */
function ceilingOnly(s: AnalyticalSurface, model: ModelState): AnalyticalSurface {
  const source = s.sourceElementId ? model.elements[s.sourceElementId] : undefined;
  if (!source || source.kind === "ceiling") return s;
  const { sourceElementId: _source, materialLayerSetId: _layers, assemblyThermal: _thermal, uValue: _u, rValue: _r, ...rest } = s;
  return rest;
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const middle = (s: AnalyticalSurface): Vec3 => {
  const n = s.verticesMm.length;
  const mean = (k: 0 | 1 | 2): number => s.verticesMm.reduce((sum, v) => sum + v[k], 0) / n;
  return [mean(0), mean(1), mean(2)];
};

/** The room wall this plenum wall continues upward: same outward face, in line with it, across the plenum wall's middle. */
function wallBelow(wall: AnalyticalSurface, below: readonly AnalyticalSurface[]): AnalyticalSurface | undefined {
  const at = middle(wall);
  const along: Vec3 = [-wall.normal[1], wall.normal[0], 0];
  const reach = (s: AnalyticalSurface): number => {
    const t = s.verticesMm.map((v) => dot(v, along) - dot(at, along));
    return Math.max(0, Math.min(...t), -Math.max(...t));
  };
  return below
    .filter((s) => dot(s.normal, wall.normal) > 0.999 && Math.abs(dot(middle(s), wall.normal) - dot(at, wall.normal)) < SAME_WALL_MM)
    .map((s) => ({ s, gap: reach(s), offset: Math.abs(dot(middle(s), wall.normal) - dot(at, wall.normal)) }))
    .filter((c) => c.gap < SAME_WALL_MM)
    .sort((a, b) => a.gap - b.gap || a.offset - b.offset)[0]?.s;
}

/**
 * Each side of a slab is on its own plane. The floor above can be higher
 * than the underside at the top of this zone. Keep the plenum wall heights
 * and close the unpaired strips above partitions without inventing heat flow.
 */
function closedFace(
  plenum: SpaceAnalyticalBoundaries,
  side: "floor" | "ceiling",
  paired: readonly AnalyticalSurface[],
  warnings: string[],
): AnalyticalSurface[] | null {
  const bases = plenum.surfaces.filter((s) => side === "floor" ? s.category.startsWith("floor_") : s.category === "ceiling");
  const base = bases[0];
  const flat = (s: AnalyticalSurface) => Math.abs(s.normal[2]) > 1 - 1e-9;
  const xy = (s: AnalyticalSurface) => s.verticesMm.map(([x, y]) => ({ x, y }));
  const gaps = base && bases.length === 1 && flat(base) && paired.every(flat) ? uncoveredPolygonPieces(xy(base), paired.map(xy)) : null;
  if (!gaps || gaps.some((ring) => signedPolygonArea(ring) < 100)) {
    warnings.push(`Check the ${side} of return plenum ${label(plenum)}. The room faces do not form a valid subdivision. The model omits plenum airflow and heat transfer through that face.`);
    return null;
  }
  const down = side === "floor";
  const z = down ? plenum.verticalBounds.baseElevationMm : plenum.verticalBounds.topElevationMm;
  const faces = paired.map((face) => ({ ...face, verticesMm: face.verticesMm.map(([x, y]): Vec3 => [x, y, z]) }));
  for (const [i, ring] of gaps.entries()) {
    const area = signedPolygonArea(ring) / 1e6;
    faces.push({
      id: `${plenum.spaceId}:${side}:unpaired:${i}`,
      spaceId: plenum.spaceId,
      category: down ? "floor_interior" : "ceiling",
      adjacency: { kind: "adiabatic" },
      verticesMm: (down ? ring.reverse() : ring).map(({ x, y }): Vec3 => [x, y, z]),
      normal: [0, 0, down ? -1 : 1],
      grossAreaM2: area,
      netAreaM2: area,
      tiltDeg: down ? 180 : 0,
      azimuthDeg: 0,
      subSurfaces: [],
    });
  }
  return faces;
}

/** Rewrites each plenum space's floor as the ceilings of the rooms under it, and its top as the floors of the rooms over it. */
export function plenumGeometry(model: ModelState, boundaries: ModelAnalyticalBoundaries): PlenumGeometry {
  const { spaces } = boundaries;
  const isPlenum = new Set(spaces.filter((s) => s.spaceRole === "plenum").map((s) => s.spaceId));
  const roomsUnder = new Map<ElementId, ElementId[]>([...isPlenum].map((id) => [id, []]));
  if (isPlenum.size === 0) return { boundaries, roomsUnder, warnings: [] };
  const warnings: string[] = [];
  const floors = new Map<ElementId, AnalyticalSurface[]>([...isPlenum].map((id) => [id, []]));
  const tops = new Map<ElementId, AnalyticalSurface[]>([...isPlenum].map((id) => [id, []]));
  const byId = new Map(spaces.map((s) => [s.spaceId, s]));

  const withCeilings = spaces.map((room) => {
    if (isPlenum.has(room.spaceId)) return room;
    let undrawn = false;
    const adjacent = new Set<ElementId>();
    const surfaces = room.surfaces.map((s) => {
      if (s.category === "floor_interior" && s.adjacency.kind === "surface") tops.get(s.adjacency.adjacentSpaceId)?.push(mirrored(s, s.adjacency.adjacentSpaceId, room.spaceId));
      if (s.category !== "ceiling" || s.adjacency.kind !== "surface") return s;
      const above = s.adjacency.adjacentSpaceId;
      const floor = floors.get(above);
      if (!floor) return s;
      const ceiling = ceilingOnly(s, model);
      undrawn ||= ceiling.sourceElementId === undefined && ceiling.uValue === undefined;
      floor.push(mirrored(ceiling, above, room.spaceId));
      adjacent.add(above);
      return ceiling;
    });
    if (adjacent.size === 0) return room;
    if (undrawn) warnings.push(`No ceiling is drawn between ${label(room)} and the return plenum above it: the default interior ceiling is used.`);
    for (const above of adjacent) {
      const plenum = byId.get(above);
      if (!plenum) continue;
      const gap = plenum.verticalBounds.baseElevationMm - room.verticalBounds.topElevationMm;
      if (Math.abs(gap) > SAME_CEILING_MM) {
        warnings.push(`The ceiling of ${label(room)} is ${lengthText(Math.abs(gap), unitSystemOf(model))} ${gap > 0 ? "below" : "above"} the floor of the return plenum over it. Its air returns straight to the unit in a ducted model. Check the ceiling height and return path.`);
      } else {
        roomsUnder.get(above)?.push(room.spaceId);
      }
    }
    return { ...room, surfaces };
  });

  const out = withCeilings.map((plenum) => {
    const floor = floors.get(plenum.spaceId);
    if (!floor) return plenum;
    if (floor.length === 0) {
      warnings.push(`Return plenum ${label(plenum)} has no room under it, so no return air passes through it. Draw it over the rooms, on a level at their ceiling height.`);
      return plenum;
    }
    const covered = floor.reduce((sum, s) => sum + s.grossAreaM2, 0);
    const open = plenum.floorAreaM2 - covered;
    if (open > plenum.floorAreaM2 * REPORTED_UNCOVERED_SHARE) {
      warnings.push(`${round1(open)} m² of the ${round1(plenum.floorAreaM2)} m² floor of return plenum ${label(plenum)} has no room under it. No heat crosses that part.`);
    }
    const top = tops.get(plenum.spaceId) ?? [];
    const underRoof = plenum.surfaces.some((s) => s.category === "roof");
    const uncovered = plenum.floorAreaM2 - top.reduce((sum, s) => sum + s.grossAreaM2, 0);
    if (top.length > 0 && (underRoof || uncovered > plenum.floorAreaM2 * REPORTED_UNCOVERED_SHARE)) {
      warnings.push(`Return plenum ${label(plenum)} is only partly under the rooms of the level above. Draw one plenum under them and one under the rest, so each has its own top.`);
    }
    const splitTop = top.length > 0 && !underRoof;
    const floorFaces = closedFace(plenum, "floor", floor, warnings);
    const topFaces = splitTop ? closedFace(plenum, "ceiling", top, warnings) : [];
    if (!floorFaces || !topFaces) roomsUnder.set(plenum.spaceId, []);
    const below = [...new Set(floor.map((s) => s.adjacency.kind === "surface" ? s.adjacency.adjacentSpaceId : undefined))]
      .flatMap((id) => id ? byId.get(id)?.surfaces ?? [] : [])
      .filter((f) => f.category === "exterior_wall" || f.category === "interior_wall" || f.category === "air_wall");
    let unmatched = 0;
    const others = plenum.surfaces
      .filter((s) => !(floorFaces && s.category.startsWith("floor_")) && !(splitTop && topFaces && s.category === "ceiling"))
      .map((s) => {
        if ((!floorFaces && s.category.startsWith("floor_")) || (!topFaces && s.category === "ceiling")) return { ...s, adjacency: { kind: "adiabatic" as const } };
        if (s.category !== "exterior_wall" || s.sourceElementId) return s;
        const from = wallBelow(s, below);
        if (from && from.category !== "exterior_wall") return { ...s, category: "interior_wall" as const, adjacency: { kind: "adiabatic" as const } };
        if (!from || from.glazedWall) {
          unmatched++;
          return s;
        }
        const { sourceElementId, materialLayerSetId, assemblyThermal, uValue, rValue } = from;
        return { ...s, ...(sourceElementId ? { sourceElementId } : {}), ...(materialLayerSetId ? { materialLayerSetId } : {}), ...(assemblyThermal ? { assemblyThermal } : {}), ...(uValue ? { uValue } : {}), ...(rValue ? { rValue } : {}) };
      });
    if (unmatched > 0) warnings.push(`${unmatched} outside wall${unmatched === 1 ? "" : "s"} of return plenum ${label(plenum)} continue${unmatched === 1 ? "s" : ""} no solid room wall below, so the default exterior wall is used there.`);
    const outside = others.reduce((sum, s) => sum + (s.category === "exterior_wall" ? s.grossAreaM2 : 0), 0);
    const inner = plenum.exteriorWallGrossAreaM2 - outside;
    return { ...plenum, exteriorWallGrossAreaM2: outside, exteriorWallNetAreaM2: plenum.exteriorWallNetAreaM2 - inner, surfaces: [...others, ...(topFaces ?? []), ...(floorFaces ?? [])] };
  });
  const sum = (of: (s: SpaceAnalyticalBoundaries) => number): number => out.reduce((total, s) => total + of(s), 0);
  const exteriorWallGrossAreaM2 = sum((s) => s.exteriorWallGrossAreaM2);
  const totals = {
    ...boundaries.totals,
    exteriorWallGrossAreaM2,
    exteriorWallNetAreaM2: sum((s) => s.exteriorWallNetAreaM2),
    wwr: exteriorWallGrossAreaM2 > 1e-9 ? boundaries.totals.windowAreaM2 / exteriorWallGrossAreaM2 : 0,
  };
  return { boundaries: { ...boundaries, spaces: out, bySpaceId: new Map(out.map((s) => [s.spaceId, s])), totals }, roomsUnder, warnings };
}

export interface ReturnZone {
  readonly spaceId: ElementId;
  readonly zoneName: string;
  readonly returnNode: string;
}

export interface CompiledReturnPlenum {
  readonly plenumSpaceId: ElementId;
  readonly zoneName: string;
  readonly airLoopName: string;
  readonly outletNode: string;
  readonly rooms: readonly ReturnZone[];
}

/** Assigns each plenum to one air loop and writes the loop's return path. */
export function createReturnPathWriter(
  model: ModelState,
  plenums: readonly ReturnPlenumInput[],
  put: (objectType: string, name: string, body: Record<string, unknown>) => void,
  warn: (message: string) => void,
): { readonly write: (loopName: string, outletNode: string, zones: readonly ReturnZone[], ductedOnly?: boolean) => readonly CompiledReturnPlenum[] } {
  const loopOf = new Map<ElementId, string>();
  // A room returns through at most one plenum. Never choose one by file order.
  const overRoom = new Map<ElementId, ReturnPlenumInput | null>();
  for (const p of plenums) {
    for (const id of new Set(p.roomSpaceIds)) overRoom.set(id, overRoom.has(id) ? null : p);
  }
  const isDucted = (spaceId: ElementId): boolean => {
    const el = model.elements[spaceId];
    return el?.kind === "space" && (el as Space).values?.[RETURN_AIR_PATH_PARAM] === "ducted";
  };
  return {
    write(loopName, outletNode, zones, ductedOnly = false) {
      if (!ductedOnly) {
        const review = sharedReturnReview(model.elements, zones.map((z) => z.spaceId));
        if (review) warn(`${loopName}: ${review}`);
      }
      const direct: string[] = [];
      const through = new Map<ReturnPlenumInput, ReturnZone[]>();
      for (const zone of zones) {
        const plenum = ductedOnly || isDucted(zone.spaceId) ? undefined : overRoom.get(zone.spaceId);
        if (plenum === null) warn(`${zone.zoneName} is under more than one plenum. Its air returns straight to ${loopName} until a single return path is established.`);
        const owner = plenum ? loopOf.get(plenum.plenumSpaceId) : undefined;
        if (!plenum || (owner !== undefined && owner !== loopName)) {
          if (plenum) warn(`Return plenum ${plenum.label} already returns air to ${owner}. EnergyPlus gives a plenum one air loop, so ${zone.zoneName} returns straight to ${loopName}. Draw a plenum space for each unit.`);
          direct.push(zone.returnNode);
          continue;
        }
        loopOf.set(plenum.plenumSpaceId, loopName);
        const group = through.get(plenum);
        if (group) group.push(zone);
        else through.set(plenum, [zone]);
      }
      const compiled = [...through].map(([plenum, rooms]): CompiledReturnPlenum => {
        const name = `${loopName}_${plenum.zoneName}_ReturnPlenum`;
        const node = `${name}_OutletNode`;
        put("AirLoopHVAC:ReturnPlenum", name, {
          zone_name: plenum.zoneName,
          zone_node_name: `${plenum.zoneName}_AirNode`,
          outlet_node_name: node,
          nodes: rooms.map((r) => ({ inlet_node_name: r.returnNode })),
        });
        return { plenumSpaceId: plenum.plenumSpaceId, zoneName: plenum.zoneName, airLoopName: loopName, outletNode: node, rooms };
      });
      const plenumNames = compiled.map((p) => `${loopName}_${p.zoneName}_ReturnPlenum`);
      const mixer = `${loopName}_ZoneMixer`;
      put("AirLoopHVAC:ZoneMixer", mixer, {
        outlet_node_name: outletNode,
        nodes: [...compiled.map((p) => p.outletNode), ...direct].map((n) => ({ inlet_node_name: n })),
      });
      put("AirLoopHVAC:ReturnPath", `${loopName}_ReturnPath`, {
        return_air_path_outlet_node_name: outletNode,
        components: [
          ...plenumNames.map((n) => ({ component_object_type: "AirLoopHVAC:ReturnPlenum", component_name: n })),
          { component_object_type: "AirLoopHVAC:ZoneMixer", component_name: mixer },
        ],
      });
      return compiled;
    },
  };
}
