/**
 * @jest-environment node
 *
 * S-530: the same synthetic grids with automatic jogging off, on, and with one head placed by hand.
 */
import { buildSheetSceneFor, buildViewScene, sceneToSvg, sheetProof, type ModelState, type Primitive } from "@permitzip/bim-kernel";
import { GRID_BUBBLE_RADIUS_MM } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { GRID_HEADS_GRIDS, GRID_HEADS_VIEWS } from "../src/seed/showcase-grid-heads";

let model: ModelState;
beforeAll(() => {
  model = createShowcaseDemoModel("grid-heads-showcase");
});

const circles = (viewId: string) => buildViewScene(model, viewId).scene.primitives.filter((p): p is Extract<Primitive, { kind: "circle" }> => p.kind === "circle" && Math.abs(p.r - GRID_BUBBLE_RADIUS_MM) < 1e-6);
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const overlapping = (cs: readonly { at: { x: number; y: number } }[]) => cs.flatMap((a, i) => cs.slice(i + 1).filter((b) => dist(a.at, b.at) < 2 * GRID_BUBBLE_RADIUS_MM - 1e-6));

describe("S-530 grid heads", () => {
  it("shows overlapping bubbles with jogging off and none with it on", () => {
    expect(circles(GRID_HEADS_VIEWS.off).length).toBe(GRID_HEADS_GRIDS.length * 2);
    expect(overlapping(circles(GRID_HEADS_VIEWS.off)).length).toBeGreaterThan(0);
    expect(circles(GRID_HEADS_VIEWS.auto).length).toBe(GRID_HEADS_GRIDS.length * 2);
    expect(overlapping(circles(GRID_HEADS_VIEWS.auto))).toEqual([]);
    expect(overlapping(circles(GRID_HEADS_VIEWS.manual))).toEqual([]);
  });

  it("moves nothing on the model and leaves widely spaced grids straight", () => {
    for (const g of GRID_HEADS_GRIDS) {
      const el = model.elements[g.id];
      if (el?.kind !== "grid") throw new Error(`${g.id} is not a grid`);
      expect(el.label).toBe(g.label);
    }
    const off = circles(GRID_HEADS_VIEWS.off).map((c) => c.at);
    const auto = circles(GRID_HEADS_VIEWS.auto).map((c) => c.at);
    // Grids 41 and 42 (8 ft apart) keep their bubbles in the same place; the crowded ones move.
    const moved = auto.filter((a) => !off.some((o) => dist(o, a) < 1e-6)).length;
    expect(moved).toBeGreaterThan(0);
    expect(moved).toBeLessThan(auto.length);
  });

  it("places the S head by hand and prints on the sheet", () => {
    const auto = circles(GRID_HEADS_VIEWS.auto).map((c) => c.at);
    const manual = circles(GRID_HEADS_VIEWS.manual).map((c) => c.at);
    expect(manual.some((m) => !auto.some((a) => dist(a, m) < 1e-6))).toBe(true);
    const scene = buildSheetSceneFor(model, "sheet-s530", { projectName: "Showcase" });
    expect(scene.primitives.filter((p) => p.kind === "text" && p.text === "Q.4").length).toBeGreaterThanOrEqual(3);
    expect(sceneToSvg(scene)).toContain("Q.4");
  });

  it("passes the sheet proof: no label or bubble overlaps another", () => {
    expect(sheetProof(model, "sheet-s530", { projectName: "Showcase" }).findings).toEqual([]);
  });
});
