/**
 * @jest-environment node
 *
 * M-311: a rooftop unit with its return open to the ceiling plenum.
 * The room is drawn in a copy of the Showcase; the sheet prints the unit's
 * air path and coil load.
 */
import { buildSheetSceneFor, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { PLENUM_ROOFTOP as P } from "../src/seed/showcase-plenum-rooftop";

describe("Showcase M-311 rooftop unit with a plenum return", () => {
  const model = createShowcaseDemoModel("showcase-plenum-rooftop");
  const sheet = sceneToSvg(buildSheetSceneFor(model, P.sheetId, { projectName: "Showcase" }))
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[\u00a0\s]+/g, " ");

  it("prints how the air mixes and a return of the supply less the outdoor air", () => {
    expect(sheet).toContain("The open return assumes room conditions. This study assumes zero relief at the unit.");
    expect(sheet).toContain("Outdoor air and return mix, then pass the cooling coil to the supply.");
    expect(sheet).toContain("Supply 2,000 CFM (944 L/s). Outdoor air 400 CFM (189 L/s). Return 1,600 CFM (755 L/s): the supply less the outdoor air.");
  });

  it("prints what was missing as placed, then a coil load that is the sum of its lines", () => {
    expect(sheet).toContain("As placed, no coil load: Connect the return duct, or mark the return port as open if it takes air from the rooms or the ceiling plenum.");
    const btuh = [...sheet.matchAll(/([\d,]+) Btu\/h \(/gi)].map((m) => Number(m[1]?.replace(/,/g, "")));
    expect(btuh).toHaveLength(6);
    const total = btuh.pop() ?? 0;
    expect(Math.min(...btuh)).toBeGreaterThan(0);
    expect(Math.abs(total - btuh.reduce((a, b) => a + b, 0))).toBeLessThanOrEqual(3);
  });

  it("prints the two distinct ways to deliver treated air and the combined load at one hour", () => {
    expect(sheet).toContain("Supply to room");
    expect(sheet).toContain("Supply to return");
    expect(sheet).toContain("separate air treatment");
  });

  it("fits the sheet and saves none of the study in the campus", () => {
    const { counts } = sheetProof(model, P.sheetId, { projectName: "Showcase" });
    expect(counts.viewport_overhang).toBe(0);
    expect(counts.title_block_overflow).toBe(0);
    expect(counts.collision).toBe(0);
    for (const id of [P.unitId, P.spaceId, P.zoneId]) expect(model.elements[id]).toBeUndefined();
  });
});
