/**
 * @jest-environment node
 *
 * The structural step symbol (`structural.step_symbol`): a drafting note on a
 * plan or detail view. It is placed, moved, turned and deleted with the
 * ordinary drawing-item commands, undoes in one step, is kept by a save and
 * reopen, draws its text on the sheet (what a PDF carries), and models no
 * step: no element is added and no elevation is set.
 */
import { buildSheetSceneFor, canonicalJson, detailComponent, detailComponents, detailItemBounds, sceneToSvg, withUpgradePolicy, type DrawingItem } from "@permitzip/bim-kernel";
import { appendShowcaseStepSymbol, STEP_SYMBOL_PREFIX, STEP_SYMBOL_SHEET, STEP_SYMBOL_VIEW } from "../src/seed/showcase-step-symbol";
import { installFirstPartyAddOns } from "../src";
import { ALL, Log, twoLevels } from "../../bim-kernel/__tests__/a13a-fixtures";

installFirstPartyAddOns();

const ID = "structural.step_symbol";
const item = (m: Log, id: string): DrawingItem | undefined => m.head.elements[id] as unknown as DrawingItem | undefined;

function withView(): Log {
  const m = twoLevels("step-symbol");
  m.ok({ type: "create_view", viewId: "v1", name: "Footing plan", viewType: "floor_plan", props: { level: "Level 1", scale: 48, discipline: "structure" } });
  return m;
}
const place = { type: "add_drawing_item", itemId: "step1", ownerId: "v1", shape: "component", points: [{ x: 1000, y: 2000 }], component: { symbolId: ID, options: { label: "STEP" } } };

describe("structural step symbol", () => {
  it("is in the detail component library under structure, with a default size", () => {
    expect(detailComponents().some((c) => c.id === ID)).toBe(true);
    const c = detailComponent(ID);
    expect(c?.category).toBe("structure");
    expect([c?.widthMm, c?.heightMm].map((v) => Math.round((v ?? 0) * 10) / 10)).toEqual([609.6, 304.8]);
  });

  it("places on a plan view without adding any model element", () => {
    const m = withView();
    const before = Object.values(m.head.elements).filter((e) => e.kind !== "drawing_item" && e.kind !== "view").length;
    m.ok(place);
    expect(item(m, "step1")).toMatchObject({ shape: "component", points: [{ x: 1000, y: 2000 }], component: { symbolId: ID } });
    expect(Object.values(m.head.elements).filter((e) => e.kind !== "drawing_item" && e.kind !== "view").length).toBe(before);
  });

  it("moves, turns and re-words it, and one Undo takes each back", () => {
    const m = withView();
    m.ok(place);
    const moved = m.ok({ type: "update_drawing_item", itemId: "step1", points: [{ x: 5000, y: 2500 }] });
    expect(item(m, "step1")?.points).toEqual([{ x: 5000, y: 2500 }]);
    const turned = m.ok({ type: "update_drawing_item", itemId: "step1", component: { symbolId: ID, rotationDeg: 90, options: { label: "STEP", crossLine: false } } });
    expect(item(m, "step1")?.component).toMatchObject({ rotationDeg: 90, options: { crossLine: false } });
    m.ok({ type: "undo", revision: turned.revision });
    expect(item(m, "step1")?.component?.rotationDeg).toBeUndefined();
    m.ok({ type: "undo", revision: moved.revision });
    expect(item(m, "step1")?.points).toEqual([{ x: 1000, y: 2000 }]);
  });

  it("deletes, and Undo brings it back exactly", () => {
    const m = withView();
    m.ok(place);
    const content = (): string => canonicalJson({ ...item(m, "step1"), version: 0, authoredRev: {} });
    const kept = content();
    const del = m.ok({ type: "delete_drawing_item", itemId: "step1" });
    // Deleted items stay as tombstones so the delete can be undone and merged.
    expect(item(m, "step1")).toMatchObject({ deleted: true });
    m.ok({ type: "undo", revision: del.revision });
    expect(content()).toBe(kept);
  });

  it("refuses a bad option in words, and keeps a bad label out", () => {
    const m = withView();
    expect(m.refused({ ...place, component: { symbolId: ID, options: { label: "A VERY LONG STEP NOTE" } } })).toMatch(/label/i);
  });

  it("survives a save and reopen", () => {
    const m = withView();
    m.ok(place);
    const reopened = JSON.parse(canonicalJson(m.head.elements)) as Record<string, DrawingItem>;
    expect(reopened["step1"]).toMatchObject({ shape: "component", component: { symbolId: ID, options: { label: "STEP" } } });
  });
});

describe("Showcase S-523", () => {
  const model = withUpgradePolicy(ALL, () => appendShowcaseStepSymbol(twoLevels("showcase-s523").head));
  it("holds two step symbols on the footing plan, one turned and without the cross line", () => {
    const steps = Object.values(model.elements).filter((e): e is DrawingItem => e.kind === "drawing_item" && e.ownerId === STEP_SYMBOL_VIEW && e.component?.symbolId === ID);
    expect(steps).toHaveLength(2);
    expect(steps.every((s) => s.id.startsWith(`${STEP_SYMBOL_PREFIX}-cmp-`))).toBe(true);
    expect(steps.map((s) => s.component?.rotationDeg ?? 0).sort()).toEqual([0, 90]);
    expect(steps.find((s) => s.component?.rotationDeg === 90)?.component).toMatchObject({ options: { crossLine: false } });
    // Both symbols sit centred across the 24-inch runs, including after rotation.
    for (const step of steps) {
      const bounds = detailItemBounds(step, (p) => p);
      if (!bounds) throw new Error("No bounds for the step symbol");
      const vertical = step.component?.rotationDeg === 90;
      const axis = vertical ? "x" : "y";
      const centreIn = vertical ? 348 : 12;
      expect((bounds.min[axis] + bounds.max[axis]) / 2).toBeCloseTo(centreIn * 25.4);
    }
  });

  it("prints the word STEP and the note on the sheet", () => {
    const scene = buildSheetSceneFor(model, STEP_SYMBOL_SHEET, { projectName: "Showcase" });
    const svg = sceneToSvg(scene).replace(/\u00a0/g, " ");
    expect(svg).toContain("STEP SYMBOL (DRAFTING NOTE)");
    expect((svg.match(/>STEP</g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(svg).toContain("NO ELEVATION IS SET, CHECKED OR CALCULATED");
  });
});
