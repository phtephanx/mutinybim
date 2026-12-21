// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * An assembly whose layers lack thermal data reports which layers, and no
 * R- or U-value: a sum over the layers that have a conductivity would
 * understate R and read as the assembly's.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  assemblyMissingLayerWords,
  assemblyThermalSummary,
  glazedWallReason,
  materialLayerSetCatalogue,
  asElementId,
  type BimElement,
  type Wall,
} from "../src";

installFirstPartyAddOns();

describe("assemblyThermalSummary honesty", () => {
  it("returns null R/U and names each layer that lacks a conductivity or a material", () => {
    const s = assemblyThermalSummary({
      id: "test.partial",
      layers: [
        { materialId: "architecture.stucco_white", thicknessMm: 22 },
        { materialId: "architecture.batt_insulation", thicknessMm: 140 },
        { materialId: "test.not_registered", thicknessMm: 100 },
      ],
    });
    expect(s.complete).toBe(false);
    expect(s.rSiM2KPerW).toBeNull();
    expect(s.rImperial).toBeNull();
    expect(s.uValueWPerM2K).toBeNull();
    expect(s.uValueImperial).toBeNull();
    expect(s.missingThermalMaterials).toEqual(["test.not_registered"]);
    expect(s.missingLayers).toEqual([{ layer: 3, materialId: "test.not_registered", thicknessMm: 100, missing: "material" }]);
    expect(assemblyMissingLayerWords(s.missingLayers[0]!)).toBe("layer 3 test.not_registered is not a registered material");
  });

  it("the stucco R-20 wall set is complete now that concrete has ISO 10456 thermal properties", () => {
    const set = materialLayerSetCatalogue().get("architecture.ext_wall_stucco_r20");
    expect(set).toBeDefined();
    const s = assemblyThermalSummary(set!);
    expect(s.complete).toBe(true);
    expect(s.missingLayers).toEqual([]);
    // 0.17 films + 0.022/k_stucco + 0.140/0.038 batt + 0.100/2.3 concrete + 0.016/0.16 gypsum
    expect(s.rSiM2KPerW).toBeGreaterThan(3.9);
    expect(s.rSiM2KPerW).toBeLessThan(4.2);
  });
});

describe("glazedWallReason", () => {
  const wall = (values: Readonly<Record<string, string | number | boolean>>): Wall => ({
    id: asElementId("w-1"),
    kind: "wall",
    version: 1,
    authoredRev: {},
    partition: { level: "L1", zone: "Z1", discipline: "architecture" },
    start: { x: 0, y: 0 },
    end: { x: 5000, y: 0 },
    thickness: 100,
    height: 3000,
    wallType: "Exterior Wall",
    placement: { kind: "line", levelId: asElementId("L1"), start: { x: 0, y: 0 }, end: { x: 5000, y: 0 }, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" },
    values,
  });
  const elementsOf = (w: Wall): Readonly<Record<string, BimElement>> => ({ [w.id]: w });

  it("names why a wall is glass, or returns null for an opaque wall", () => {
    const glassMat = wall({ "material.id": "architecture.curtain_wall_glass" });
    expect(glazedWallReason(elementsOf(glassMat), glassMat)).toBe("glazing_material");
    const curtain = wall({ "architecture.wall_function": "CURTAIN" });
    expect(glazedWallReason(elementsOf(curtain), curtain)).toBe("curtain_function");
    const stucco = wall({ "material.layer_set": "architecture.ext_wall_stucco_r20" });
    expect(glazedWallReason(elementsOf(stucco), stucco)).toBeNull();
  });
});
