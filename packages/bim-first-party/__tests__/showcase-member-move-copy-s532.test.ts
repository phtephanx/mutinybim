/**
 * @jest-environment node
 *
 * Showcase S-532: a bay of two columns, a girder and two anchored footings
 * moved with one `move_elements`, then copied with one `copy_elements`.
 */
import { buildSheetSceneFor, columnVerticalSpan, sceneToSvg, sheetProof, visibleViewLevelElements } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { MEMBER_COPY_IDS, MEMBER_MOVE_IDS, MEMBER_MOVE_PLAN_VIEW, MEMBER_MOVE_SHEET } from "../src/seed/showcase-member-move-copy";

const model = createShowcaseDemoModel("showcase-s532");

describe("Showcase S-532: members moved and copied", () => {
  it("keeps the girder's length through the move and the copy, and the footings on their columns", () => {
    const moved = model.elements[MEMBER_MOVE_IDS.girder];
    const copy = model.elements[MEMBER_COPY_IDS.girder];
    if (moved?.kind !== "beam" || copy?.kind !== "beam") throw new Error("Missing S-532 girders");
    expect(copy.end.x - copy.start.x).toBeCloseTo(moved.end.x - moved.start.x, 6);
    expect(copy.start.y - moved.start.y).toBeCloseTo(24 * 304.8, 6);
    const plan = model.elements[MEMBER_MOVE_PLAN_VIEW];
    if (plan?.kind !== "view") throw new Error("Missing S-532 plan");
    const inPlan = visibleViewLevelElements(model, plan).map(el => el.id);
    for (const ids of [MEMBER_MOVE_IDS, MEMBER_COPY_IDS]) {
      expect(inPlan).toEqual(expect.arrayContaining(Object.values(ids)));
      const beam = model.elements[ids.girder];
      if (beam?.kind !== "beam" || beam.placement?.kind !== "line") throw new Error("Missing S-532 beam line");
      expect(beam.placement.vertical).toBe("bottom");
      for (const [footingId, columnId] of [[ids.footingWest, ids.west], [ids.footingEast, ids.east]] as const) {
        const footing = model.elements[footingId];
        const column = model.elements[columnId];
        if (footing?.kind !== "component" || column?.kind !== "column") throw new Error("Missing S-532 support");
        expect(footing.anchor).toEqual({ kind: "element", id: columnId });
        expect(footing.position).toEqual(column.position);
        const end = columnId === ids.west ? "start" : "end";
        expect(beam[end]).toEqual(column.position);
        expect(beam.placement[end === "start" ? "startOffsetMm" : "endOffsetMm"]).toBe(columnVerticalSpan(model.elements, column, 0).topZMm);
      }
    }
  });

  it("prints the plan, the schedule and the note on S-532", () => {
    const svg = sceneToSvg(buildSheetSceneFor(model, MEMBER_MOVE_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(svg).toContain("MEMBERS MOVED AND COPIED");
    expect(svg).toContain("GIRDERS AFTER MOVE AND COPY");
    for (const mark of ["MV-G1", "MV-G2"]) expect(svg.split(`>${mark}<`).length - 1).toBe(2);
    expect(sheetProof(model, MEMBER_MOVE_SHEET, { projectName: "Showcase" }).counts).toMatchObject({ unit_leak: 0 });
  });
});
