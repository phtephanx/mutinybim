// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * A ceiling return plenum in the EnergyPlus document. The model here is two
 * rooms side by side with a plenum space over them; the runs of the real
 * program are in bim-mcp's energyplus-smoke test.
 */
import { extractModelAnalyticalBoundaries, SPACE_ROLE_KEY, asElementId, type BimElement, type ElementId, type ModelState, type Space } from "@permitzip/bim-kernel";
import { RETURN_AIR_PATH_PARAM, SPACE_THERMAL_PARAM, compileModelToEpJson, resolveSpaceInternalLoads } from "../src";
import { createReturnPathWriter, plenumGeometry, type ReturnPlenumInput } from "../src/epjson/return-plenum";

const core = { version: 1, authoredRev: {} };
const id = (s: string): ElementId => asElementId(s);
const level = (name: string, elevationMm: number, buildingStory: boolean): BimElement => ({ ...core, id: id(name), kind: "level", name, elevationMm, buildingStory }) as BimElement;
const M = 1000;
function room(name: string, levelId: string, x0: number, x1: number, ceilingHeightMm: number, values: Record<string, string | number> = {}): Space {
  const outline = [{ x: x0 * M, y: 0 }, { x: x1 * M, y: 0 }, { x: x1 * M, y: 5 * M }, { x: x0 * M, y: 5 * M }];
  return { ...core, id: id(name), kind: "space", number: name, name: "Room", levelId: id(levelId), bounds: { kind: "outline", outline }, origin: { kind: "drawn" }, ceilingHeightMm, values };
}
const PLENUM = { [SPACE_ROLE_KEY]: "plenum" };
const model = (...elements: BimElement[]): ModelState => ({ modelId: "plenum", revision: 1, elements: Object.fromEntries(elements.map((e) => [e.id, e])) }) as unknown as ModelState;

const storey = [level("L1", 0, true), level("CLG", 2700, false), room("A", "L1", 0, 6, 2700), room("B", "L1", 6, 10, 2700)];
const underRoof = model(...storey, room("P", "CLG", 0, 10, 900, PLENUM));

type Obj = Record<string, unknown>;
const objects = (m: ModelState, type: string): Record<string, Obj> => (compileModelToEpJson(m).epJson as Record<string, Record<string, Obj> | undefined>)[type] ?? {};
const layersOf = (constructions: Record<string, Obj>, name: string): unknown[] => {
  const own = constructions[name] ?? {};
  return [own.outside_layer, ...Object.keys(own).filter((k) => k.startsWith("layer_")).sort().map((k) => own[k])];
};
/** Every pair of facing surfaces names each other and lists the same layers, one the reverse of the other. */
function pairs(m: ModelState): number {
  const surfaces = objects(m, "BuildingSurface:Detailed");
  const constructions = objects(m, "Construction");
  const facing = Object.entries(surfaces).filter(([, s]) => s.outside_boundary_condition === "Surface");
  for (const [name, s] of facing) {
    const other = surfaces[String(s.outside_boundary_condition_object)];
    expect(other?.outside_boundary_condition_object).toBe(name);
    expect(layersOf(constructions, String(s.construction_name)).reverse()).toEqual(layersOf(constructions, String(other?.construction_name)));
  }
  return facing.length;
}

describe("a return plenum in the energy model", () => {
  it("is a zone with no people, thermostat, outdoor air or system of its own, and no floor area in the total", () => {
    const compiled = compileModelToEpJson(underRoof);
    const zones = objects(underRoof, "Zone");
    expect(Object.keys(zones)).toEqual(["Zone_A_A", "Zone_B_B", "Zone_P_P"]);
    expect(zones.Zone_P_P).toMatchObject({ part_of_total_floor_area: "No", floor_area: 50, volume: 45 });
    expect(compiled.spaceToZoneName.has(id("P"))).toBe(false);
    for (const type of ["People", "Lights", "ZoneControl:Thermostat", "Sizing:Zone", "DesignSpecification:OutdoorAir", "ZoneHVAC:EquipmentConnections"]) {
      const named = JSON.stringify(objects(underRoof, type));
      expect(named).not.toContain("Zone_P_P");
      expect(`${type} ${named}`).toContain("Zone_A_A");
    }
    expect(compiled.watchedElementIds).toContain("P");
    expect(compiled.warnings.join(" ")).toContain('Use hvacMode "auto" to return air through it');
  });

  it("has the rooms' own ceilings as its floor, one per room, and keeps its roof and outside walls", () => {
    const plenum = Object.values(objects(underRoof, "BuildingSurface:Detailed")).filter((s) => s.zone_name === "Zone_P_P");
    expect(plenum.map((s) => `${String(s.surface_type)} ${String(s.outside_boundary_condition)}`).sort()).toEqual(["Floor Surface", "Floor Surface", "Roof Outdoors", "Wall Outdoors", "Wall Outdoors", "Wall Outdoors", "Wall Outdoors"]);
    expect(pairs(underRoof)).toBe(6); // two ceilings and the partition, from both sides
  });

  it("under an upper storey has the upper rooms' floors as its top", () => {
    const twoStorey = model(...storey, room("P", "CLG", 0, 10, 900, PLENUM), level("L2", 3600, true), room("C", "L2", 0, 3, 2700), room("D", "L2", 3, 10, 2700));
    const plenum = Object.values(objects(twoStorey, "BuildingSurface:Detailed")).filter((s) => s.zone_name === "Zone_P_P");
    expect(plenum.filter((s) => s.outside_boundary_condition === "Surface").map((s) => s.surface_type).sort()).toEqual(["Ceiling", "Ceiling", "Floor", "Floor"]);
    expect(plenum.filter((s) => s.surface_type === "Roof")).toEqual([]);
    pairs(twoStorey);
  });

  it("closes the partition footprint without increasing heat exchange, and respects the slab underside", () => {
    const building = model(
      level("L1", 0, true), level("CLG", 2700, false), level("L2", 3750, true),
      room("A", "L1", 0, 4.9, 2700), room("B", "L1", 5.1, 10, 2700),
      room("P", "CLG", 0, 10, 900, PLENUM), room("C", "L2", 0, 10, 2700),
    );
    const geometry = plenumGeometry(building, extractModelAnalyticalBoundaries(building));
    const surfaces = geometry.boundaries.spaces.find((s) => s.spaceId === "P")?.surfaces ?? [];
    const floor = surfaces.filter((s) => s.category === "floor_interior");
    expect(floor.filter((s) => s.adjacency.kind === "surface").map((s) => s.grossAreaM2)).toEqual([24.5, 24.5]);
    expect(floor.find((s) => s.adjacency.kind === "adiabatic")?.grossAreaM2).toBeCloseTo(1);
    const top = surfaces.find((s) => s.category === "ceiling");
    expect(top?.verticesMm.map((v) => v[2])).toEqual([3600, 3600, 3600, 3600]);
    expect(objects(building, "Zone").Zone_P_P).toMatchObject({ volume: 45, floor_area: 50 });
    expect(pairs(building)).toBeGreaterThanOrEqual(6);
  });

  it("withholds an ambiguous plenum when the adjacent room extends past the outline", () => {
    const m = model(level("L1", 0, true), level("CLG", 2700, false), room("A", "L1", 0, 6, 2700), room("P", "CLG", 0, 5, 900, PLENUM));
    const geometry = plenumGeometry(m, extractModelAnalyticalBoundaries(m));
    expect(geometry.roomsUnder.get(id("P"))).toEqual([]);
    expect(geometry.warnings.join()).toContain("do not form a valid subdivision");
  });

  it("does not face the outdoors over a partition", () => {
    // Only room A is under the plenum: its side over the A/B partition meets B's ceiling space.
    const overA = model(...storey, room("P", "CLG", 0, 6, 900, PLENUM));
    const walls = Object.values(objects(overA, "BuildingSurface:Detailed")).filter((s) => s.zone_name === "Zone_P_P" && s.surface_type === "Wall");
    expect(walls.map((s) => s.outside_boundary_condition).sort()).toEqual(["Adiabatic", "Outdoors", "Outdoors", "Outdoors"]);
    // Rooms: 2 × 10 m and 2 × 5 m of 2.7 m wall. Plenum: 6, 6 and 5 m of 0.9 m wall.
    expect(compileModelToEpJson(overA).boundaries.totals.exteriorWallGrossAreaM2).toBeCloseTo(81 + 15.3, 6);
  });

  it("does not turn a ceiling gap into a return path", () => {
    const mismatch = model(...storey.filter((e) => e.id !== "A"), room("A", "L1", 0, 6, 2400), room("P", "CLG", 0, 10, 900, PLENUM));
    const geometry = plenumGeometry(mismatch, extractModelAnalyticalBoundaries(mismatch));
    expect(geometry.roomsUnder.get(id("P"))).toEqual([id("B")]);
    expect(geometry.warnings.join()).toMatch(/A Room.*returns straight/);
  });

  it("says when the ceiling heights don't meet, part of it is over no room, or no room is under it", () => {
    const warnings = (m: ModelState): string => compileModelToEpJson(m).warnings.join("\n");
    const [l1, clg, , b] = storey as [BimElement, BimElement, BimElement, BimElement];
    expect(warnings(model(l1, clg, room("A", "L1", 0, 6, 2400), b, room("P", "CLG", 0, 10, 900, PLENUM)))).toMatch(/ceiling of A Room is .* below the floor of the return plenum/);
    expect(warnings(model(...storey, room("P", "CLG", 0, 14, 900, PLENUM)))).toContain("20 m² of the 70 m² floor of return plenum P Room has no room under it");
    expect(warnings(model(...storey, room("P", "CLG", 20, 24, 900, PLENUM)))).toContain("has no room under it, so no return air passes through it");
  });

  it("goes with the level asked for, though it stands on a ceiling level", () => {
    const zones = (compileModelToEpJson(underRoof, { levelId: id("L1") }).epJson as Record<string, object>).Zone ?? {};
    expect(Object.keys(zones)).toHaveLength(3);
  });

  it("counts only the lights and equipment written on it", () => {
    const authored = room("P", "CLG", 0, 10, 900, { ...PLENUM, [SPACE_THERMAL_PARAM.plugLoadWPerM2]: 4 });
    expect(resolveSpaceInternalLoads(model(...storey, authored), authored, 50)).toMatchObject({ occupants: 0, lightingW: 0, equipmentW: 200, totalOutdoorAirM3PerS: 0 });
  });
});

describe("lighting heat to the return air", () => {
  const lights = (pct?: number): Obj | undefined => {
    const a = room("A", "L1", 0, 6, 2700, pct === undefined ? {} : { [SPACE_THERMAL_PARAM.lightingToReturnPct]: pct });
    return Object.values(objects(model(...storey.filter((e) => e.id !== "A"), a), "Lights")).find((l) => JSON.stringify(l).includes("Zone_A_A"));
  };
  it("is none unless a share is given, and the parts still add to one", () => {
    expect(lights()).toMatchObject({ return_air_fraction: 0, fraction_radiant: 0.42, fraction_visible: 0.18 });
    expect(lights(30)).toMatchObject({ return_air_fraction: 0.3, fraction_radiant: 0.294, fraction_visible: 0.126 });
  });
});

describe("a floor between two storeys", () => {
  it("is one assembly, listed in reverse from the room below", () => {
    // EnergyPlus stops with a fatal error when the two faces list different layers.
    expect(pairs(model(...storey, level("L2", 2700, true), room("C", "L2", 0, 6, 2700), room("D", "L2", 6, 10, 2700)))).toBeGreaterThanOrEqual(8);
  });
});

describe("the return path", () => {
  const plenum: ReturnPlenumInput = { plenumSpaceId: id("P"), zoneName: "ZP", label: "P", roomSpaceIds: [id("A"), id("B")] };
  const zone = (name: string) => ({ spaceId: id(name), zoneName: `Z${name}`, returnNode: `${name}_Return` });
  function written(m: ModelState): { put: Record<string, Obj>; warnings: string[]; writer: ReturnType<typeof createReturnPathWriter> } {
    const put: Record<string, Obj> = {};
    const warnings: string[] = [];
    return { put, warnings, writer: createReturnPathWriter(m, [plenum], (type, name, body) => { put[`${type}|${name}`] = body; }, (w) => warnings.push(w)) };
  }

  it("takes the plenum's rooms through it and a ducted room round it", () => {
    const ducted = model(...storey.filter((e) => e.id !== "B"), room("B", "L1", 6, 10, 2700, { [RETURN_AIR_PATH_PARAM]: "ducted" }));
    const { put, writer } = written(ducted);
    expect(writer.write("U1", "U1_Out", [zone("A"), zone("B")]).map((p) => p.rooms.map((r) => r.zoneName))).toEqual([["ZA"]]);
    expect(put["AirLoopHVAC:ReturnPlenum|U1_ZP_ReturnPlenum"]).toMatchObject({ zone_name: "ZP", nodes: [{ inlet_node_name: "A_Return" }] });
    expect(put["AirLoopHVAC:ZoneMixer|U1_ZoneMixer"]).toEqual({ outlet_node_name: "U1_Out", nodes: [{ inlet_node_name: "U1_ZP_ReturnPlenum_OutletNode" }, { inlet_node_name: "B_Return" }] });
    expect(put["AirLoopHVAC:ReturnPath|U1_ReturnPath"]?.components).toHaveLength(2);
  });

  it("gives a plenum to one air loop and says so to the next", () => {
    const { put, warnings, writer } = written(underRoof);
    writer.write("U1", "U1_Out", [zone("A")]);
    expect(writer.write("U2", "U2_Out", [zone("B")])).toEqual([]);
    expect(warnings).toEqual([expect.stringContaining("Return plenum P already returns air to U1")]);
    expect(put["AirLoopHVAC:ZoneMixer|U2_ZoneMixer"]?.nodes).toEqual([{ inlet_node_name: "B_Return" }]);
  });

  it("does not assign an ambiguous room to whichever plenum was listed first", () => {
    const other = { ...plenum, plenumSpaceId: id("Q"), zoneName: "ZQ", label: "Q", roomSpaceIds: [id("A")] };
    for (const order of [[plenum, other], [other, plenum]]) {
      const warnings: string[] = [];
      const writer = createReturnPathWriter(underRoof, order, () => {}, (message) => warnings.push(message));
      expect(writer.write("U1", "U1_Out", [zone("A"), zone("B")]).map((p) => p.rooms.map((r) => r.zoneName))).toEqual([["ZB"]]);
      expect(warnings.join()).toMatch(/ZA.*more than one plenum/);
    }
  });

  it("leaves a dedicated outdoor air unit's path in duct", () => {
    const { writer } = written(underRoof);
    expect(writer.write("DOAS", "D_Out", [zone("A")], true)).toEqual([]);
  });
});
