/**
 * @jest-environment node
 *
 * annotation-lost-anchor: a note, tag or dimension on a locked 3D view is
 * tied to the model. When its element is hidden in the view or deleted, the
 * print leaves it off, and the check says so instead of leaving a silent gap.
 */
import { type ModelState, type View3dCamera } from "@permitzip/bim-kernel";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { commit, FT } from "../../bim-kernel/__tests__/c7c-fixtures";
import { config, engineFor } from "./fixtures";

const SW: View3dCamera = { eye: { x: -40 * FT, y: -60 * FT, z: 69 * FT }, target: { x: 20 * FT, y: 0, z: 9 * FT }, up: { x: 0, y: 0, z: 1 }, fovDeg: 45, orthoHeightMm: 30000 };
const BOX = { center: { x: 20 * FT, y: 0, z: 7 * FT }, halfSize: { x: 25 * FT, y: 8 * FT, z: 7 * FT }, rotationDeg: 0 };
const TRUNK = "seg-trunk";

const lost = (m: ModelState): string[] =>
  engineFor(m)
    .check({ config: config({ ruleset: "documents" }) })
    .filter((f) => f.rule === "annotation-lost-anchor")
    .map((f) => f.message);

/** The demo trunk in a locked isometric, with a note on a leader and a dimension along its length. */
function annotated(): ModelState {
  let m = createDemoModel();
  m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  m = commit(m, { type: "create_3d_view", viewId: "v-3d", name: "Trunk detail", camera: SW, cropBox: BOX, projection: "orthographic" });
  m = commit(m, { type: "set_view_properties", viewId: "v-3d", props: { locked: true } });
  m = commit(m, {
    type: "create_text_note",
    itemId: "n-1",
    ownerId: "v-3d",
    at: { x: -4000, y: 3500 },
    width: 40,
    paragraphs: [{ runs: [{ text: "SEAL ALL JOINTS" }] }],
    leaders: [{ to: { x: 0, y: 0 }, anchor: { elementId: TRUNK, point: { x: 0.25, y: 0.5, z: 1 } } }],
  });
  return commit(m, {
    type: "add_drawing_item",
    itemId: "d-1",
    ownerId: "v-3d",
    shape: "dimension",
    points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }],
    dim: { kind: "aligned", offsetMm: -10, anchors3d: [{ elementId: TRUNK, point: { x: 0, y: 0.5, z: 0.5 } }, { elementId: TRUNK, point: { x: 1, y: 0.5, z: 0.5 } }] },
  });
}

describe("annotation-lost-anchor", () => {
  it("near miss: annotation whose element the view draws raises nothing", () => {
    expect(lost(annotated())).toEqual([]);
  });

  it("fires once for each note and dimension whose element the view hides, and names the element", () => {
    const m = commit(annotated(), { type: "set_view_properties", viewId: "v-3d", props: { hiddenElementIds: [TRUNK] } });
    expect(lost(m).sort()).toEqual([
      `A dimension on 3D view Trunk detail does not print: the view does not draw ${TRUNK}, which it points at`,
      `A note on 3D view Trunk detail does not print: the view does not draw ${TRUNK}, which it points at`,
    ]);
  });

  it("fires for annotation left behind when its element is deleted", () => {
    let m = annotated();
    m = commit(m, { type: "create_elements", idPrefix: "w", kind: "wall", levelId: "lvl-1", points: [{ x: 5 * FT, y: 6 * FT }, { x: 15 * FT, y: 6 * FT }], size: { thicknessMm: 200, heightMm: 3000 } });
    const wall = Object.values(m.elements).find((el) => el.kind === "wall")?.id;
    if (!wall) throw new Error("no wall");
    m = commit(m, {
      type: "add_drawing_item",
      itemId: "d-w",
      ownerId: "v-3d",
      shape: "dimension",
      points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }],
      dim: { kind: "aligned", offsetMm: 8, anchors3d: [{ elementId: wall, point: { x: 0, y: 0.5, z: 1 } }, { elementId: wall, point: { x: 1, y: 0.5, z: 1 } }] },
    });
    expect(lost(m)).toEqual([]);
    m = commit(m, { type: "delete_elements", ids: [wall], policy: "refuse" });
    expect(lost(m)).toEqual([`A dimension on 3D view Trunk detail does not print: ${wall}, which it points at, was deleted`]);
  });
});
