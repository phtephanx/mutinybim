/** @jest-environment node */
/**
 * Mixed versions: a component's anchor and supports, and a dimension to the side of a footing, are stored only by
 * peers that read `placement:anchors`. An older server would refuse the command's shape outright; this release says
 * so in plain words instead, and everything it already stored keeps working.
 */
import { PLACEMENT_ANCHORS_FEATURE } from "../src";
import { twoLevels } from "./a13a-fixtures";

const OLDER = (f: string) => f !== PLACEMENT_ANCHORS_FEATURE;

function frame() {
  const m = twoLevels("placement-anchors-feature");
  m.ok({ type: "create_element", kind: "column", elementId: "C1", levelId: "L1", placement: { kind: "point", position: { x: 0, y: 0 } } });
  m.ok({ type: "create_element", kind: "component", category: "footing", classId: "struct.footing_pad", elementId: "F1", levelId: "L1", size: { widthMm: 1500, depthMm: 1500 }, placement: { kind: "point", position: { x: 0, y: 0 } } });
  m.ok({ type: "create_view", viewId: "plan", name: "Foundation Plan", viewType: "floor_plan", props: { level: "Level 1", scale: 50 } });
  return m;
}
const edgeDim = { type: "add_drawing_item", itemId: "d1", ownerId: "plan", shape: "dimension", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], dim: { kind: "linear", direction: "horizontal", refs: [{ elementId: "F1", anchor: "edge_minx" }, { elementId: "F1", anchor: "edge_maxx" }], offsetMm: -8 } };

describe("placement:anchors on an older server", () => {
  it("refuses an anchor and a supports list in plain words, changing nothing", () => {
    const m = frame();
    expect(m.refused({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: "C1" } }, OLDER)).toContain("older version");
    expect(m.refused({ type: "set_element_supports", elementId: "F1", supports: ["C1"] }, OLDER)).toContain("older version");
    const f = m.head.elements.F1;
    expect(f?.kind === "component" ? [f.anchor, f.supports] : null).toEqual([undefined, undefined]);
  });

  it("refuses a dimension to a footing's side, and keeps a dimension to its centre", () => {
    const m = frame();
    expect(m.refused(edgeDim, OLDER)).toContain("older version");
    m.ok({ ...edgeDim, itemId: "d2", dim: { ...edgeDim.dim, refs: [{ elementId: "C1", anchor: "center" }, { elementId: "F1", anchor: "center" }] } }, OLDER);
  });

  it("a server of this release stores all three", () => {
    const m = frame();
    m.ok({ type: "set_element_anchor", elementId: "F1", anchor: { kind: "element", id: "C1" } });
    m.ok({ type: "set_element_supports", elementId: "F1", supports: ["C1"] });
    m.ok(edgeDim);
  });
});
