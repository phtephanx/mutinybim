/**
 * @jest-environment node
 *
 * The Showcase shows a pocket door (idea bank #394): D201 in the Level 2 core
 * wall slides into a pocket in that wall. A-103's Door Schedule reads
 * "Pocket, sliding to right", and A-102's plan draws the pocket dashed on the
 * side it slides to, clear of the receptacle at 6 ft and the wet-wall tee at
 * 21 ft along that wall.
 */
import { OPENING_VOID_ROW, scheduleV2Paper, type PlanGraphic, type ViewElement } from "@permitzip/bim-kernel";
import { CASED_OPENING_BODY, CASED_OPENING_PLAN_GRAPHICS, DOOR_BODY, DOOR_PLAN_GRAPHICS, DOOR_POCKET_KEY } from "@permitzip/bim-pack-architecture";
import { createShowcaseDemoModel } from "../src/seed";

const FT = 304.8;
type Poly = Extract<PlanGraphic, { form: "polyline" }>;

describe("Showcase pocket door D201", () => {
  const model = createShowcaseDemoModel("pocket-door");
  const door = model.elements["d-201"];

  it("is a sliding door with the pocket flag", () => {
    expect(door?.kind).toBe("opening");
    expect((door as { values?: Record<string, unknown> }).values?.[DOOR_POCKET_KEY]).toBe(true);
  });

  it("reads Pocket in A-103's Door Schedule", () => {
    const view = model.elements["view-sched-doors"] as ViewElement;
    const paper = scheduleV2Paper(model, view.props!.scheduleV2!);
    if (paper.kind !== "list") throw new Error("expected a list schedule");
    const { rows } = paper.table.evaluated;
    const row = rows.find((r) => r.includes("D201"));
    expect(row).toContain("Pocket, sliding to right");
    expect(rows.find(r => r.includes("CO201"))).toEqual(expect.arrayContaining(["Cased opening", "No leaf"]));
  });

  it("keeps CO201 open below the head on the same host and draws a single closed leaf for D201", () => {
    const passage = model.elements["co-201"]!;
    if (passage.kind !== "opening" || door?.kind !== "opening") throw new Error("Missing Showcase pair");
    expect(passage.hostId).toBe(door.hostId);
    expect(OPENING_VOID_ROW.voidOf(passage, model.elements[door.hostId]!, model.elements)?.role).toBe("open");
    // A passage reaches the floor: its hole starts at the wall's base.
    expect(Math.min(...OPENING_VOID_ROW.voidOf(passage, model.elements[door.hostId]!, model.elements)!.profile.map((q) => q.y))).toBe(0);
    const context = { elements: model.elements, floorMm: 0 };
    expect(CASED_OPENING_BODY.solids(passage, context)).toHaveLength(3);
    expect(DOOR_BODY.solids(door, context)).toHaveLength(4);
    const lines = CASED_OPENING_PLAN_GRAPHICS.planGraphics(passage, { elements: model.elements, scale: 100, levelId: "L2", detail: "medium", drawing: "view", lookingUp: false, connectedTo: () => null });
    expect(lines?.map(g => g.form)).toEqual(["polyline", "polyline", "polyline", "tag_place"]);
  });

  it("draws its pocket inside the core wall, north of the door and clear of what else the wall holds", () => {
    const graphics = DOOR_PLAN_GRAPHICS.planGraphics(door!, { elements: model.elements, scale: 100, levelId: "L2", detail: "medium", drawing: "view", lookingUp: false, connectedTo: () => null }) ?? [];
    const pockets = graphics.filter((g): g is Poly => g.form === "polyline" && g.closed && g.dash === "dashed");
    expect(pockets).toHaveLength(1);
    // The core wall runs north along x = 18 ft; D201 is 3 ft wide, centred 8.75 ft along it.
    const xs = pockets[0]!.points.map((p) => p.x);
    const ys = pockets[0]!.points.map((p) => p.y);
    // Inside the wall's thickness...
    expect(Math.min(...xs)).toBeGreaterThan(18 * FT - 100);
    expect(Math.max(...xs)).toBeLessThan(18 * FT + 100);
    // The dry pocket stops before the face of the steel column at grid 2B.
    const column = model.elements["col-l2-2b"];
    const control = model.elements["sw-e1"];
    if (column?.kind !== "column" || control?.kind !== "part" || door?.kind !== "opening") throw new Error("Missing pocket context");
    expect(Math.min(...ys)).toBeCloseTo(door.offset + door.width / 2);
    expect(Math.max(...ys)).toBeLessThan(column.position.y - column.size.y / 2);
    expect(control.position.y).toBeLessThan(door.offset - door.width / 2);
    expect(control.position.y).toBeGreaterThan(6 * FT);
  });
});
