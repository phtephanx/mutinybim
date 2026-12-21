import { ARCHITECTURE_PACK } from "@permitzip/bim-pack-architecture";
import { openingKeepOutZones } from "../src";
import { PackSet, withPackSet } from "../src/packs";
import { element, twoLevels } from "./a13a-fixtures";

const ZONES = {
  "architecture.keep_out_headroom_mm": 600,
  "architecture.keep_out_backroom_mm": 2500,
  "architecture.keep_out_sideroom_left_mm": 300,
  "architecture.keep_out_sideroom_right_mm": 450,
  "architecture.keep_out_operator_service_mm": 700,
  "architecture.keep_out_operator_side": "right",
};

describe("opening keep-out zones", () => {
  it("resolves typed door zones from command-created geometry and preserves the host side", () => {
    withPackSet(PackSet.create([ARCHITECTURE_PACK]), () => {
      const m = twoLevels("opening-zones");
      m.ok({ type: "create_element_type", typeId: "sectional", name: "Sectional", classId: "arch.sectional_door", forKinds: ["opening"], values: ZONES });
      m.ok({ type: "create_element", elementId: "wall", kind: "wall", levelId: "L2", size: { thicknessMm: 200, heightMm: 4000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 5000, y: 0 } } });
      m.ok({ type: "create_hosted", elementId: "door", kind: "opening", openingType: "door", mark: "O-1", hostId: "wall", s: 2500, side: -1, typeId: "sectional", size: { widthMm: 3000, heightMm: 2400 } });
      m.ok({ type: "set_element_class", elementIds: ["door"], classId: "arch.sectional_door" });
      const door = element(m.head, "door");
      if (door.kind !== "opening") throw new Error("expected a hosted opening");

      const zones = openingKeepOutZones(m.head, door);
      expect(door.values?.["host.side"]).toBe(-1);
      expect(zones.map((z) => z.id)).toEqual(["headroom", "sideroom-left", "sideroom-right", "operator-service"]);
      // Headroom: above the head, over the opening plus both siderooms, back to the backroom depth.
      expect(zones[0]).toMatchObject({ bottomMm: 6400, topMm: 7000 });
      expect(zones[0]?.corners.map((p) => p.x)).toEqual([700, 700, 4450, 4450]);
      expect(zones[0]?.corners[0]?.y).toBeCloseTo(-100, 5);
      expect(zones[0]?.corners[2]?.y).toBeCloseTo(-2600, 5);
      // Siderooms run from the floor to the head beside each jamb; nothing reserves the floor in front of the opening.
      expect(zones[1]).toMatchObject({ bottomMm: 4000, topMm: 6400 });
      expect(zones[1]?.corners.map((p) => p.x)).toEqual([700, 700, 1000, 1000]);
      // Operator service starts beyond the right sideroom.
      expect(zones[3]?.corners.map((p) => p.x)).toEqual([4450, 4450, 5150, 5150]);
      m.ok({ type: "create_hosted", elementId: "swing", kind: "opening", openingType: "door", mark: "D-1", hostId: "wall", s: 500, side: 1, size: { widthMm: 900, heightMm: 2100 } });
      const swing = element(m.head, "swing");
      if (swing.kind !== "opening") throw new Error("expected a hosted opening");
      expect(openingKeepOutZones(m.head, swing)).toEqual([]);
    });
  });

  it("keeps valid zones when one type dimension is missing or invalid", () => {
    withPackSet(PackSet.create([ARCHITECTURE_PACK]), () => {
      const m = twoLevels("partial-opening-zones");
      m.ok({ type: "create_element_type", typeId: "partial", name: "Partial", classId: "arch.sectional_door", forKinds: ["opening"], values: {
        ...ZONES,
        "architecture.keep_out_headroom_mm": 0,
      } });
      m.ok({ type: "create_element", elementId: "wall", kind: "wall", levelId: "L2", size: { thicknessMm: 200, heightMm: 4000 }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 5000, y: 0 } } });
      m.ok({ type: "create_hosted", elementId: "door", kind: "opening", openingType: "door", mark: "O-1", hostId: "wall", s: 2500, side: 1, typeId: "partial", size: { widthMm: 3000, heightMm: 2400 } });
      m.ok({ type: "set_element_class", elementIds: ["door"], classId: "arch.sectional_door" });
      const door = element(m.head, "door");
      if (door.kind !== "opening") throw new Error("expected a hosted opening");
      expect(openingKeepOutZones(m.head, door).map((zone) => zone.id)).toEqual(["sideroom-left", "sideroom-right", "operator-service"]);
    });
  });
});
