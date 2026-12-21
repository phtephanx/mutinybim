// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  DEFAULT_SETTINGS, asElementId, type BimElement, type ModelState, type Revision, type Wall,
} from "@permitzip/bim-kernel";
import { compileModelToEpJson } from "../src";

beforeAll(() => installFirstPartyAddOns());

/** A glazed south wall and independently specified windows in the north wall. */
function compileGlazing(south: number, windows: readonly number[]) {
  const levelId = asElementId("L1");
  const record = (id: string) => ({ id: asElementId(id), version: 1, authoredRev: {} });
  const outline = [{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 10000, y: 6000 }, { x: 0, y: 6000 }];
  const walls: Wall[] = outline.map((start, i) => {
    const end = outline[(i + 1) % 4]!;
    return {
      ...record("wall-" + i), kind: "wall", partition: { level: "L1", zone: "Z1", discipline: "architecture" },
      start, end, thickness: 200, height: 3000, wallType: "Exterior Wall",
      placement: { kind: "line", levelId, start, end, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" },
      ...(i === 0 ? { values: { "material.id": "architecture.curtain_wall_glass", "architecture.thermal_transmittance": 2.27, "architecture.shgc": south } } : {}),
    };
  });
  const elements: BimElement[] = [
    { ...record("L1"), kind: "level", name: "Level 1", elevationMm: 0, buildingStory: true },
    ...walls,
    {
      ...record("room"), kind: "space", number: "1", name: "Room", levelId, origin: { kind: "drawn" }, ceilingHeightMm: 3000,
      bounds: { kind: "bounded", levelId, seed: { x: 5000, y: 3000 }, outline, boundary: walls.map(({ id, start, end }) => ({ elementId: id, start, end })) },
    },
  ];
  windows.forEach((shgc, i) => {
    const offset = 1000 + 1500 * i;
    elements.push({
      ...record("window-" + i), kind: "opening", openingType: "window", mark: "W" + i, hostId: walls[2]!.id, offset,
      width: 800, height: 1000, position: { x: 10000 - offset, y: 6000 },
      values: { "opening.sill_mm": 800, "architecture.shgc": shgc, "architecture.thermal_transmittance": 2.27004 },
    });
  });
  const model: ModelState = { modelId: "glazing", revision: 0 as Revision, elements: Object.fromEntries(elements.map(e => [e.id, e])), connections: [], settings: DEFAULT_SETTINGS };
  const result = compileModelToEpJson(model);
  const doc = result.epJson as Record<string, Record<string, Record<string, unknown>>>;
  const glazing = [...result.subSurfaceConstructionNames.values()].map(name => {
    const key = String(doc.Construction![name]!.outside_layer);
    return { invalid: result.invalidGlazingConstructions.has(name), ...doc["WindowMaterial:SimpleGlazingSystem"]![key] };
  });
  return { glazing, warnings: result.warnings };
}

it("retains distinct valid SHGC and U values through construction registration", () => {
  const { glazing } = compileGlazing(0.2324, [0.2321, 0.2322, 0.0004, 0.9996]);
  expect(glazing).toHaveLength(5);
  expect(glazing).toContainEqual(expect.objectContaining({ u_factor: 2.27, solar_heat_gain_coefficient: 0.2324, invalid: false }));
  for (const value of [0.2321, 0.2322, 0.0004, 0.9996]) {
    expect(glazing).toContainEqual(expect.objectContaining({ u_factor: 2.27004, solar_heat_gain_coefficient: value, invalid: false }));
  }
});

it("discloses endpoint substitutions separately from a valid window with the same SHGC", () => {
  const { glazing, warnings } = compileGlazing(1, [0, 1, 0.38]);
  expect(glazing).toHaveLength(4);
  expect(glazing.filter(g => g.invalid)).toHaveLength(3);
  for (const material of glazing) expect(material).toMatchObject({ solar_heat_gain_coefficient: 0.38 });
  expect(warnings.join(" ")).toMatch(/window-0.*SHGC 0.*simulation only/);
  expect(warnings.join(" ")).toMatch(/wall-0.*SHGC 1.*simulation only/);
});
