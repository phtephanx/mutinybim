/**
 * @jest-environment node
 *
 * Dimensions that tie a footing to a grid line, a column or another footing keep their references (element id and
 * which point of it), not numbers: every value is worked out again when the plan is drawn, so it follows a footing that
 * is moved, resized, turned, or that follows its own anchor. (Drawing-item dimensions did this for line elements and
 * centre points; the four box-edge anchors add a footing's sides.)
 */
import { buildViewScene, dimensionLabels, dimensionPoints, dimensionValues, documentIndex, type DrawingItem, type ModelState, type ViewElement } from "../src";
import { element, twoLevels } from "./a13a-fixtures";

function plan() {
  const m = twoLevels("foundation-dims");
  m.ok({ type: "create_element", kind: "grid", elementId: "g1", label: "1", levelId: "L1", placement: { kind: "line", start: { x: 0, y: -2000 }, end: { x: 0, y: 6000 } } });
  m.ok({ type: "create_element", kind: "column", elementId: "C1", levelId: "L1", size: { widthMm: 400, depthMm: 400 }, placement: { kind: "point", position: { x: 3000, y: 2000 } } });
  m.ok({ type: "create_element", kind: "component", category: "footing", classId: "struct.footing_pad", elementId: "F1", levelId: "L1", size: { widthMm: 1800, depthMm: 1200 }, placement: { kind: "point", position: { x: 3000, y: 2000 } } });
  m.ok({ type: "create_view", viewId: "plan", name: "Foundation Plan", viewType: "floor_plan", props: { level: "Level 1", scale: 50 } });
  return m;
}
const view = (m: ModelState): ViewElement => {
  const v = m.elements.plan;
  if (v?.kind !== "view") throw new Error("no plan");
  return v;
};
const dimension = (m: ReturnType<typeof plan>, id: string, a: { elementId: string; anchor: string }, b: { elementId: string; anchor: string }, direction: "horizontal" | "vertical" = "horizontal") =>
  m.ok({ type: "add_drawing_item", itemId: id, ownerId: "plan", shape: "dimension", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], dim: { kind: "linear", direction, refs: [a, b], offsetMm: -8 } });
const item = (m: ModelState, id: string): DrawingItem => {
  const it = documentIndex(m).itemsByOwner.get("plan")?.find((i) => i.id === id);
  if (!it) throw new Error(`no ${id}`);
  return it;
};
const value = (m: ModelState, id: string) => dimensionValues(m, view(m), item(m, id))[0];
const place = (id: string, x: number, y: number, rotationDeg = 0) => ({ type: "set_element_placement", elementId: id, placement: { kind: "point", levelId: "L1", position: { x, y }, offsetMm: 0, rotationDeg } });

describe("associative foundation dimensions", () => {
  it("grid to footing centre, and footing edge to column face, re-resolve when the footing moves", () => {
    const m = plan();
    dimension(m, "d-grid", { elementId: "g1", anchor: "mid" }, { elementId: "F1", anchor: "center" });
    dimension(m, "d-edge", { elementId: "C1", anchor: "edge_maxx" }, { elementId: "F1", anchor: "edge_maxx" });
    dimension(m, "d-width", { elementId: "F1", anchor: "edge_minx" }, { elementId: "F1", anchor: "edge_maxx" });
    expect(value(m.head, "d-grid")).toBe(3000);
    expect(value(m.head, "d-edge")).toBe(700);
    expect(value(m.head, "d-width")).toBe(1800);
    m.ok({ type: "move_elements", ids: ["F1"], delta: { x: 500, y: 0 } });
    expect(value(m.head, "d-grid")).toBe(3500);
    expect(value(m.head, "d-edge")).toBe(1200);
    expect(value(m.head, "d-width")).toBe(1800);
    // Retyped to a wider footing: the edge anchors follow the new size. (Undo and redo are the model's own; the dimension keeps no history.)
    m.ok({ type: "create_element_type", typeId: "t-big", name: "Big", forKinds: ["component"], size: { widthMm: 2400, depthMm: 1200 } });
    m.ok({ type: "set_element_type", elementIds: ["F1"], typeId: "t-big" });
    expect(value(m.head, "d-width")).toBe(2400);
    expect(dimensionLabels(m.head, view(m.head), item(m.head, "d-width"))).toHaveLength(1);
  });

  it("follows a footing that follows its column, and a turned footing's own axes", () => {
    const m = plan();
    m.ok({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: "C1" } });
    dimension(m, "d-grid", { elementId: "g1", anchor: "mid" }, { elementId: "F1", anchor: "center" });
    dimension(m, "d-y", { elementId: "F1", anchor: "edge_miny" }, { elementId: "F1", anchor: "edge_maxy" }, "vertical");
    m.ok(place("C1", 4000, 2000));
    expect(value(m.head, "d-grid")).toBe(4000);
    // Turned a quarter: its local x-axis now points up the page, so the +y edge anchors sit on the sides.
    m.ok({ type: "set_element_placement", elementId: "F1", placement: { kind: "point", levelId: "L1", position: { x: 4000, y: 2000 }, offsetMm: 0, rotationDeg: 90 } });
    expect(dimensionPoints(m.head, view(m.head), item(m.head, "d-y")).points.map((p) => Math.round(p.x))).toEqual([4600, 3400]);
  });

  it("reads as orphaned (keeping its drawn points) once what it measures is deleted, and on an element with no plan box", () => {
    const m = plan();
    dimension(m, "d-grid", { elementId: "g1", anchor: "edge_minx" }, { elementId: "F1", anchor: "center" });
    expect(dimensionPoints(m.head, view(m.head), item(m.head, "d-grid")).orphaned).toEqual([0]);
    dimension(m, "d-gone", { elementId: "C1", anchor: "center" }, { elementId: "F1", anchor: "edge_minx" });
    m.ok({ type: "delete_elements", ids: ["F1"], policy: "disconnect" });
    expect(dimensionPoints(m.head, view(m.head), item(m.head, "d-gone")).orphaned).toEqual([1]);
  });

  it("draws on the plan with its value in the model's units", () => {
    const m = plan();
    dimension(m, "d-width", { elementId: "F1", anchor: "edge_minx" }, { elementId: "F1", anchor: "edge_maxx" });
    const { scene } = buildViewScene(m.head, "plan");
    expect(scene.primitives.some((p) => p.kind === "text" && p.text.length > 0 && p.text.includes("5'-10"))).toBe(true);
    expect(element(m.head, "F1")).toMatchObject({ size: { x: 1800, y: 1200 } });
  });
});
