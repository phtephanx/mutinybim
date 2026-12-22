// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * M-309: the ceiling space over room 103 is RTU-1's return plenum.
 * It is under Level 2 rooms, so its top is their floors as its bottom is the
 * room's ceiling, and it is no room in the load tables.
 */
import { buildSheetSceneFor, renderFieldBlock, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { compileModelToEpJson, evaluateAnalyticalDesignDaySpaces, extractThermalEnvelopeAndAssumptions } from "@permitzip/bim-pack-thermal";
import { createShowcaseDemoModel } from "../src/seed";
import { RETURN_PLENUM_SHEET, RETURN_PLENUM_SPACE, returnPlenumStudy } from "../src/seed/showcase-return-plenum";

describe("Showcase M-309 ceiling return plenum", () => {
  const model = createShowcaseDemoModel("showcase-return-plenum");
  const study = returnPlenumStudy(model);

  it("returns room 103 through the plenum and the unit's other rooms straight to it", () => {
    expect(study.airLoopName).toBe("RTU_RTU-1");
    expect(study.rooms.filter((r) => r.through === "plenum").map((r) => r.label.slice(0, 3))).toEqual(["103"]);
    expect(study.rooms.filter((r) => r.label.includes("RESTROOM")).map((r) => r.through)).toEqual(["straight to the unit", "straight to the unit"]);
    expect(study.rooms.length).toBeGreaterThan(2);
  });

  it("flags both restroom connections on the actual return loop without making up exhaust rates", () => {
    const compiled = compileModelToEpJson(model, { hvacMode: "auto" });
    expect(study.returnReview).toMatch(/102 RESTROOM.*202 RESTROOM.*shared return/);
    expect(compiled.warnings).toContain(`${study.airLoopName}: ${study.returnReview}`);
  });

  it("has the rooms' ceilings under it, the upper rooms' floors over it, and faces outdoors only over outside walls", () => {
    const facing = (side: string): string[] => study.sides.filter((s) => s.side === side).map((s) => s.faces.slice(0, 3));
    expect(facing("Floor").sort()).toEqual(["103"]);
    expect(facing("Top").sort()).toEqual(["203"]);
    expect(facing("Roof")).toEqual([]);
    expect(facing("Wall").sort()).toEqual(["Cei", "Cei", "Out", "Out"]);
    expect(new Set(study.sides.filter((s) => s.faces === "Ceiling space beyond").map((s) => s.boundary))).toEqual(new Set(["Adiabatic"]));
  });

  it("is no room in the envelope's assumptions, and adds no floor area", () => {
    const envelope = extractThermalEnvelopeAndAssumptions(model);
    expect(envelope.spaceAssumptions.map((r) => r.spaceId)).not.toContain(RETURN_PLENUM_SPACE);
    expect(envelope.spaceAssumptions.reduce((sum, r) => sum + r.areaM2, 0)).toBeCloseTo(envelope.totals.conditionedFloorM2, 0);
    expect(evaluateAnalyticalDesignDaySpaces({ model }).spaces.map((s) => s.spaceId)).not.toContain(RETURN_PLENUM_SPACE);
  });

  it("keeps the return zone out of the M-301 room list and floor-area totals", () => {
    const item = model.elements["blk-m301-loads"];
    if (item?.kind !== "drawing_item" || !item.block) throw new Error("Missing M-301 room loads");
    const loads = renderFieldBlock(model, item.block);
    expect(loads.text).toContain("201 CONFERENCE");
    expect(loads.text).not.toMatch(/PL-1|RETURN PLENUM/i);
    expect(loads.text).toMatch(/watertight \d+\/20/);
  });

  it("prints on the sheet and fits it", () => {
    const text = sceneToSvg(buildSheetSceneFor(model, RETURN_PLENUM_SHEET, { projectName: "Showcase" })).replace(/<[^>]+>/g, " ").replace(/[\u00a0\s]+/g, " ").toLowerCase();
    for (const words of ["through pl-1", "straight to the unit", "adiabatic", "needs licensed review", "thermal_power", "check exhaust", "outdoor air connection", "do not add heat"]) expect(text).toContain(words);
    expect(sheetProof(model, RETURN_PLENUM_SHEET, { projectName: "Showcase" }).findings).toEqual([]);
  });
});
