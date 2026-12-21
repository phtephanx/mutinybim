// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Internal loads from a space use that also carries an exhaust rate. Before
 * this change a use's exhaust rate was pinned onto the same quantity as its
 * outdoor air, so the last airflow-per-area rate won: an art classroom's
 * 0.7 cfm/ft² of exhaust was read as its outdoor air instead of 0.18 cfm/ft².
 */
import { pinSpaceUse, pinnedUseForCommand } from "@permitzip/bim-calc";
import { asElementId, DEFAULT_SETTINGS, type BimElement, type ModelState, type Space } from "@permitzip/bim-kernel";
import { spaceUseCatalog, spaceUseRateTargets } from "@permitzip/bim-library";
import { convert, toSI } from "@permitzip/bim-units";
import { resolveSpaceInternalLoads } from "../src";

const L1 = asElementId("L1");

function spaceWithUse(useId: string): { readonly model: ModelState; readonly space: Space } {
  const { catalog } = spaceUseCatalog();
  const row = catalog.get(useId);
  if (!row) throw new Error(`no space use ${useId}`);
  const pinned = pinSpaceUse(catalog.libraryId, row, spaceUseRateTargets());
  if (typeof pinned === "string") throw new Error(pinned);
  const space: Space = { id: asElementId("sp-1"), kind: "space", version: 1, authoredRev: {}, number: "101", name: row.name, levelId: L1, bounds: { kind: "none" }, origin: { kind: "drawn" }, use: pinnedUseForCommand(pinned) };
  const level: BimElement = { id: L1, kind: "level", version: 1, authoredRev: {}, name: "Level 1", elevationMm: 0 };
  return { model: { modelId: "internal-loads", revision: 0 as ModelState["revision"], elements: { [L1]: level, [space.id]: space }, connections: [], settings: DEFAULT_SETTINGS }, space };
}

const AREA_M2 = toSI(1000, "ft2");
const cfm = (m3PerS: number): number => convert(m3PerS, "m3/s", "cfm");

describe("internal loads from a space use", () => {
  it("a 1,000 ft² art classroom: 20 people at 10 cfm each plus 0.18 cfm/ft² is 380 cfm of outdoor air, with the 0.7 cfm/ft² of exhaust left out of it", () => {
    const { model, space } = spaceWithUse("art_classroom");
    const loads = resolveSpaceInternalLoads(model, space, AREA_M2);
    expect(loads.sources.outdoorAir).toBe("space_use");
    expect(loads.sources.occupants).toBe("space_use");
    expect(loads.occupants).toBeCloseTo(20, 3);
    expect(cfm(loads.oaPerPersonM3PerS)).toBeCloseTo(10, 2);
    expect(cfm(loads.oaPerAreaM3PerSM2) * toSI(1, "ft2")).toBeCloseTo(0.18, 3);
    expect(cfm(loads.totalOutdoorAirM3PerS)).toBeCloseTo(380, 0);
  });

  it("a classroom for ages 5 to 8 reads the same lighting and plug-load basis as the older classroom row; a gym floor has none yet and says it used the fallback", () => {
    const k2 = spaceWithUse("classroom_5_8");
    const young = resolveSpaceInternalLoads(k2.model, k2.space, AREA_M2);
    const nine = spaceWithUse("classroom_9_plus");
    const older = resolveSpaceInternalLoads(nine.model, nine.space, AREA_M2);
    expect(young.sources).toMatchObject({ lighting: "space_use", equipment: "space_use", outdoorAir: "space_use" });
    expect(young.lpdWPerM2).toBeCloseTo(older.lpdWPerM2, 6);
    expect(young.plugLoadWPerM2).toBeCloseTo(older.plugLoadWPerM2, 6);
    expect(young.occupants).toBeCloseTo(25, 3);
    const gym = spaceWithUse("gym_play_area");
    const floor = resolveSpaceInternalLoads(gym.model, gym.space, AREA_M2);
    expect(floor.sources).toMatchObject({ occupants: "space_use", outdoorAir: "space_use", lighting: "ashrae_default", equipment: "ashrae_default" });
    expect(cfm(floor.totalOutdoorAirM3PerS)).toBeCloseTo(20 * 7 + 0.18 * 1000, 0);
  });
});
