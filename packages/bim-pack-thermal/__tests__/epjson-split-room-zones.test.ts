// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Showcase room 219 is split into 219A and 219B (split_space). The split keeps
 * room 219's record, but the energy model holds it once, as its sub-rooms: no
 * EnergyPlus zone for 219, so its volume, internal loads, infiltration and
 * windows are not written a second time beside 219A and 219B. The design-day
 * loads and the envelope summary read the same zones. An HVAC unit that sits
 * in, is linked to, or names room 219 goes to its sub-rooms.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { withShowcaseFixture } from "../../bim-first-party/testing/showcase";
import {
  asElementId,
  extractSpaceAnalyticalBoundaries,
  type BimElement,
  type ElementId,
  type ModelState,
  type PartInstance,
  type PartTypeElement,
  type Space,
  type Zone,
} from "@permitzip/bim-kernel";
import { compileModelToEpJson, extractThermalEnvelopeAndAssumptions, type EpJsonCompileResult } from "../src";
import { compileHvacTopologyToEpJson } from "../src/epjson/hvac-topology";
import { evaluateAnalyticalDesignDaySpaces } from "../src/solver/analytical-design-day";

beforeAll(() => {
  installFirstPartyAddOns();
});
const freshShowcase = withShowcaseFixture();

const PARENT = "sp-219";
const SUB_ROOMS = ["sp-219a", "sp-219b"];
/** Window WDC-5 crosses the 219A / 219B room line on the east wall. */
const WDC5 = "win-dh-noc-e1";

let model: ModelState;
let compiled: EpJsonCompileResult;
beforeAll(() => {
  model = freshShowcase("split-room-zones");
  compiled = compileModelToEpJson(model);
});

describe("a split room is written to the energy model once, as its sub-rooms", () => {
  it("writes zones for 219A and 219B and none for room 219", () => {
    const zones = Object.keys(compiled.epJson["Zone"] ?? {});
    expect(compiled.spaceToZoneName.has(asElementId(PARENT))).toBe(false);
    for (const id of SUB_ROOMS) expect(zones).toContain(compiled.spaceToZoneName.get(asElementId(id)));
    // No object anywhere names a zone for the parent (people, lights, infiltration, ideal loads, surfaces).
    expect(compiled.jsonText).not.toContain("Zone_219_sp-219");
    expect(compiled.counts.zones).toBe(compiled.boundaries.spaces.length);
    expect(compiled.boundaries.spaces.map((s) => s.spaceId)).not.toContain(PARENT);
  });

  it("counts room 219's floor, volume and window WDC-5 once, across its sub-rooms", () => {
    const parent = extractSpaceAnalyticalBoundaries(model, asElementId(PARENT))!;
    const kids = compiled.boundaries.spaces.filter((s) => SUB_ROOMS.includes(s.spaceId));
    expect(kids).toHaveLength(2);
    expect(kids.reduce((a, s) => a + s.floorAreaM2, 0)).toBeCloseTo(parent.floorAreaM2, 3);
    expect(kids.reduce((a, s) => a + s.volumeM3, 0)).toBeCloseTo(parent.volumeM3, 1);

    const wdc5 = (model.elements[WDC5] as { width: number; height: number });
    const glazed = compiled.boundaries.spaces.flatMap((s) => s.surfaces.flatMap((f) => f.subSurfaces.filter((x) => x.elementId === WDC5)));
    expect(glazed.reduce((a, x) => a + x.grossAreaM2, 0)).toBeCloseTo((wdc5.width * wdc5.height) / 1e6, 6);
    const rows = compiled.openingFits.filter((f) => f.elementId === WDC5);
    expect(rows.map((f) => f.zoneName).sort()).toEqual(SUB_ROOMS.map((id) => compiled.spaceToZoneName.get(asElementId(id))).sort());
  });

  it("design-day loads and the envelope summary list 219A and 219B, not room 219", () => {
    const loads = evaluateAnalyticalDesignDaySpaces({ model });
    const loadIds = loads.spaces.map((s) => s.spaceId);
    expect(loadIds).not.toContain(PARENT);
    for (const id of SUB_ROOMS) expect(loadIds).toContain(id);

    const envelope = extractThermalEnvelopeAndAssumptions(model);
    const rowIds = envelope.spaceAssumptions.map((r) => r.spaceId);
    expect(rowIds).not.toContain(PARENT);
    for (const id of SUB_ROOMS) expect(rowIds).toContain(id);
    const area = envelope.spaceAssumptions.reduce((a, r) => a + r.areaM2, 0);
    expect(area).toBeCloseTo(compiled.boundaries.totals.occupiedFloorAreaM2, 0);
  });
});

describe("an HVAC unit for room 219 goes to its sub-rooms", () => {
  const core = { version: 1, authoredRev: {} };
  const ptacType: PartTypeElement = {
    ...core, id: asElementId("pt-split-ptac"), kind: "part_type",
    definition: {
      familyName: "Packaged terminal unit", typeName: "12k", category: "mechanical_equipment",
      typeParams: [], typeValues: { heating_type: "electric_resistance" }, instanceParams: [], connectors: [],
      geometry: [], symbol: [], tagFields: ["mark"], source: { kind: "builtin", libraryVersion: "1.0" },
    },
  };
  const unit = (id: string, mark: string, at: Space, values: Record<string, string> = {}): PartInstance => {
    const seed = at.bounds.kind === "bounded" ? at.bounds.seed : { x: 0, y: 0 };
    return { ...core, id: asElementId(id), kind: "part", typeId: ptacType.id, levelId: at.levelId!, position: seed, offsetMm: 0, rotationDeg: 0, mark, values };
  };

  it("by where it sits, by a zone naming room 219, or by space_id naming room 219", () => {
    const [a, b] = SUB_ROOMS.map((id) => model.elements[id] as Space) as [Space, Space];
    const zone: Zone = { ...core, id: asElementId("z-219-whole"), kind: "zone", name: "Room 219", purpose: "thermal", spaceIds: [asElementId(PARENT)], bounds: { kind: "spaces", spaceIds: [asElementId(PARENT)] }, servedBy: asElementId("eq-served") };
    const extras: BimElement[] = [
      ptacType,
      unit("eq-placed", "PTAC-PLACED", a),
      unit("eq-served", "PTAC-SERVED", a),
      unit("eq-named", "PTAC-NAMED", b, { space_id: PARENT }),
      zone,
    ];
    const elements: Record<string, BimElement> = {};
    for (const [id, el] of Object.entries(model.elements)) if (el.kind !== "part" && el.kind !== "zone" && el.kind !== "mep_system" && el.kind !== "service_link") elements[id] = el;
    for (const el of extras) elements[el.id] = el;
    const zones = [...compiled.spaceToZoneName.entries()].filter(([sid]) => SUB_ROOMS.includes(sid)).map(([spaceId, zoneName]) => ({ spaceId, zoneName }));
    const res = compileHvacTopologyToEpJson({ ...model, elements }, zones);
    const zoneOf = (sid: string): string => compiled.spaceToZoneName.get(sid as ElementId)!;
    const byMark = Object.fromEntries(res.summary.equipment.map((e) => [e.equipmentMark, e]));
    expect(byMark["PTAC-PLACED"]).toMatchObject({ zoneNames: [zoneOf("sp-219a")], mappedBy: "location" });
    expect(byMark["PTAC-SERVED"]).toMatchObject({ zoneNames: [zoneOf("sp-219a"), zoneOf("sp-219b")].sort(), mappedBy: "served" });
    expect(byMark["PTAC-NAMED"]).toMatchObject({ zoneNames: [zoneOf("sp-219b")], mappedBy: "location" });
  });
});
