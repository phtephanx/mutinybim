/** @jest-environment node */
import { planObstaclesInBand, segmentOutlineDistance, sheetProof } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel, showcaseInUnits } from "../src/seed/showcase";
import { PATH_OF_TRAVEL_PLAN, PATH_OF_TRAVEL_SHEET, showcasePathOfTravel, showcasePathsOfTravel } from "../src/seed/showcase-path-of-travel";

/**
 * A-1099: each Level 1 room of the main building routed to D101, D105 or the front door D107 for a 36 in.
 * body narrowing to 32 in. in a doorway, past everything the Showcase places there.
 */
describe("Showcase A-1099 path of travel", () => {
  const model = createShowcaseDemoModel();
  const study = showcasePathsOfTravel(model)!;

  it("routes the open rooms out, and finds the two that are shut in and the two doorways with something in them", () => {
    const by = Object.fromEntries(study.routes.map((r) => [r.origin.split(" ")[0], r]));
    expect(by["101"]).toMatchObject({ status: "reached", target: "D101" });
    expect(by["103"]).toMatchObject({ status: "reached", target: "D107", through: ["d-107"] });
    expect(by["104"]).toMatchObject({ status: "reached", target: "D107", through: ["d-104", "d-107"] });
    // The restroom's stalls and the studio's tables leave less than 36 in.
    expect(by["102"]?.status).toBe("not_found");
    expect(by["105"]?.status).toBe("not_found");
    // Two fused disconnects stand in front of D102; D105 is cut beside a column.
    expect(study.obstructed.find((d) => d.opening === "d-102")?.by).toEqual(["sd-1e", "sd-2d"]);
    expect(study.obstructed.find((d) => d.opening === "d-105")?.by).toContain("col-l1-2c");
  });

  it("keeps every piece of every route 18 in. clear, or 16 in. in a doorway, of everything in the band", () => {
    const read = planObstaclesInBand(model, "L1", { bottomMm: 50, topMm: 2000 });
    for (const r of study.routes) {
      if (r.status !== "reached") continue;
      expect(r.minClearanceMm).toBeGreaterThanOrEqual(406.5 - 1e-6);
      for (let k = 0; k + 1 < r.route.length; k++) {
        let d = Infinity;
        for (const o of read.obstacles) d = Math.min(d, segmentOutlineDistance(r.route[k]!, r.route[k + 1]!, o.outline));
        expect(d).toBeGreaterThanOrEqual(406.5 - 1e-6);
      }
    }
  });

  it("identifies unread geometry in the study and on the printed note", () => {
    expect(study.unread).toContain("gs-existing-grade");
    const note = showcasePathOfTravel(model).find((c) => c.type === "create_text_note");
    expect(JSON.stringify(note)).toContain("Incomplete check.");
    expect(JSON.stringify(note)).toContain("gs-existing-grade");
  });

  it.each(["imperial", "metric"] as const)("keeps A-1099 legible with %s project units", (units) => {
    const proof = sheetProof(showcaseInUnits(model, units), PATH_OF_TRAVEL_SHEET, { projectName: "MutinyBIM Showcase" });
    expect(proof.findings).toEqual([]);
  });

  it("draws the routes on a Level 1 plan placed on A-1099", () => {
    const els = Object.values(model.elements);
    expect(model.elements[PATH_OF_TRAVEL_SHEET]).toMatchObject({ kind: "sheet", number: "A-1099" });
    expect(els.some((e) => e.kind === "viewport" && e.sheetId === PATH_OF_TRAVEL_SHEET && e.viewId === PATH_OF_TRAVEL_PLAN)).toBe(true);
    expect(els.filter((e) => e.kind === "drawing_item" && e.ownerId === PATH_OF_TRAVEL_PLAN).length).toBeGreaterThanOrEqual(6);
  });
});
