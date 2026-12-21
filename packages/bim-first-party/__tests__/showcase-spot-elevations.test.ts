// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Showcase C-101: a west-lawn tie-in grading surface built only from three
 * named spot elevations (`spotElevationIds`), listed and drawn on the sheet.
 */
import { buildSheetSceneFor, sceneToSvg } from "@permitzip/bim-kernel";
import { readGradingSurfaces, readSpotElevations } from "@permitzip/bim-pack-civil";
import { to } from "@permitzip/bim-units";
import { createShowcaseDemoModel } from "../src/seed";

const SPOT_IDS = ["spot-c101-fg-w1", "spot-c101-fg-w2", "spot-c101-me"];

describe("Showcase spot-elevation tie-in surface", () => {
  const model = createShowcaseDemoModel("showcase-spot-elevations");

  it("builds the west lawn tie-in TIN from exactly the three named spots", () => {
    const tin = readGradingSurfaces(model.elements).surfaces.find((s) => s.id === "gs-west-lawn-spots");
    if (!tin) throw new Error("no spot-built surface");
    expect(tin).toMatchObject({ name: "West Lawn Tie-In (Spots)", role: "proposed" });
    expect(tin.faces).toHaveLength(1);
    const spots = new Map(readSpotElevations(model.elements).map((s) => [s.id, s]));
    expect(tin.points.map((p) => p.id).sort()).toEqual(SPOT_IDS);
    for (const p of tin.points) {
      const spot = spots.get(p.id)!;
      expect(to(p.easting, "mm")).toBeCloseTo(spot.xMm, 3);
      expect(to(p.northing, "mm")).toBeCloseTo(spot.yMm, 3);
      expect(to(p.elevation, "mm")).toBeCloseTo(spot.elevationMm, 3);
    }
    expect(spots.get("spot-c101-me")).toMatchObject({ role: "meet", basis: "survey" });
  });

  it("prints the survey shot in project elevations on C-101 and 102 ft higher on the tied C-106", () => {
    const texts = (id: string) => sceneToSvg(buildSheetSceneFor(model, id, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(texts("sheet-c101")).toContain(">ME -1.39'<");
    expect(texts("sheet-c106")).toContain(">ME 100.61'<");
    expect(texts("sheet-c102")).not.toContain(">ME -1.39'<");
  });

  it("prints the spots and lists the spot-built surface on C-101", () => {
    const svg = sceneToSvg(buildSheetSceneFor(model, "sheet-c101", { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(svg).toContain("West Lawn Tie-In (Spots)");
    expect(svg).toContain("The west lawn tie-in TIN is built from");
    for (const code of ["ME ", "FG ", "TC "]) expect(svg).toMatch(new RegExp(`>${code}-?\\d+\\.\\d\\d'<`));
  });
});
