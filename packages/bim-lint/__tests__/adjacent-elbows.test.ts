/** @jest-environment node */
import { withUpgradePolicy } from "@permitzip/bim-kernel";
import { IN, Model, config, engineFor } from "./fixtures";

it("allows the short leg between two vent elbows but catches a separate vent through the bend", () => {
  const m = new Model();
  const vent = {
    type: "route_run", domain: "pipe", levelId: "lvl-1",
    system: { id: "vent", kind: "vent", name: "Vent" },
    size: { shape: "pipe", nominalMm: 2 * IN, material: "pvc" },
  } as const;
  const clashes = () => engineFor(m.head).check({ config: config(), onlyRules: ["clash-self", "clash-soft"] });
  withUpgradePolicy(() => true, () => {
    // Two quarter bends 151 mm apart leave less than an inch between
    // each swept bend and the opposite leg of this joined offset.
    m.ok({ ...vent, idPrefix: "offset", elevationMm: 2000, points: [
      { x: -1500, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 151 }, { x: 0, y: 151, elevationMm: 1300 },
    ] });
    expect(clashes()).toEqual([]);
    m.ok({ ...vent, idPrefix: "cross", elevationMm: 1500, points: [
      { x: -20, y: 20 }, { x: -20, y: 20, elevationMm: 2500 },
    ] });
    expect(clashes()).toContainEqual(expect.objectContaining({
      rule: "clash-self", elementIds: expect.arrayContaining(["offset-f1", "cross-s1"]),
    }));
  });
});
