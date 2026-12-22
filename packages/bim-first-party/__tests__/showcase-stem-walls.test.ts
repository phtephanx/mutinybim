/**
 * @jest-environment node
 *
 * S-531: concrete stem walls on a perimeter of continuous footings.
 */
import { measureElement, sheetProof, buildSheetSceneFor, buildViewScene, sceneToSvg, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { elementShape } from "@permitzip/bim-lint";
import { FOOTING_SURFACE_FACE_ROW, foundationDisplayMark, planStemWall, wallSupportStatus } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { FOUNDATION_TYPES_ELEMENTS, FOUNDATION_TYPE_IDS } from "../src/seed/showcase-foundation-types";
import { STEM_WALLS_EXTRA_IDS, STEM_WALLS_FOOTINGS, STEM_WALLS_OFFSET_MM, STEM_WALLS_RING_IDS, STEM_WALLS_SHEET, STEM_WALLS_TOP_OFFSET_MM, STEM_WALLS_VIEWS } from "../src/seed/showcase-stem-walls";

let model: ModelState;
beforeAll(() => {
  model = createShowcaseDemoModel("stem-walls-showcase");
});

const wall = (id: string) => {
  const el = model.elements[id];
  if (el?.kind !== "wall") throw new Error(`${id} is not a wall`);
  return el;
};
const values = (el: BimElement) => (el as { values?: Record<string, unknown> }).values ?? {};

describe("S-531 stem walls", () => {
  it("has a perimeter of four footings with a stem wall on each, plus a flush wall and a fixed wall", () => {
    expect(STEM_WALLS_FOOTINGS.every((f) => model.elements[f.id]?.kind === "component")).toBe(true);
    for (const id of [...STEM_WALLS_RING_IDS, ...STEM_WALLS_EXTRA_IDS]) {
      expect(wall(id).classId).toBe("struct.stem_wall");
      expect(values(wall(id))["struct.wall_support_id"]).toMatch(/^s531-f/);
    }
    expect(values(wall("s531-sw-6"))["struct.wall_support_mode"]).toBe("fixed");
    expect(values(wall("s531-sw-5"))["struct.wall_alignment"]).toBe("left");
    // SW6 is off-center by a chosen distance, and its centerline really is that far from the footing's.
    expect(values(wall("s531-sw-6"))["struct.wall_alignment"]).toBe("offset");
    expect(wall("s531-sw-6").start.y - (model.elements["s531-fx"] as { placement: { position: { y: number } } }).placement.position.y).toBeCloseTo(STEM_WALLS_OFFSET_MM, 0);
  });

  it("stands every wall on its footing top, narrower than the footing, with the footing untouched and f'c left blank", () => {
    for (const id of [...STEM_WALLS_RING_IDS, ...STEM_WALLS_EXTRA_IDS]) {
      const w = wall(id);
      expect(w.thickness).toBeLessThan(24 * 25.4);
      const shape = elementShape(model.elements, w, () => 0);
      if (!shape) throw new Error(`${id} has no body`);
      expect(shape.box.min.z).toBeCloseTo(STEM_WALLS_TOP_OFFSET_MM, 0);
      expect(wallSupportStatus(model.elements, w).state).toBe("ok");
      expect(values(w)["struct.wall_fc"]).toBeUndefined();
      expect(values(w)["struct.wall_reinf_notes"]).toBeUndefined();
    }
  });

  it("draws the plan, the section through two walls and the 3D view, and prints on S-531", () => {
    expect(buildViewScene(model, STEM_WALLS_VIEWS.plan).scene.primitives.length).toBeGreaterThan(10);
    expect(buildViewScene(model, STEM_WALLS_VIEWS.section).scene.primitives.length).toBeGreaterThan(10);
    expect(buildViewScene(model, STEM_WALLS_VIEWS.threeD).scene.primitives.length).toBeGreaterThan(10);
    const svg = sceneToSvg(buildSheetSceneFor(model, STEM_WALLS_SHEET, { projectName: "Showcase" }));
    expect(svg).toContain("S-531");
    expect(svg).toContain("CONCRETE STEM WALLS");
  });
});

it("the perimeter has exactly 160 cubic feet of footing concrete and one unique sheet", () => {
  const quantity = STEM_WALLS_FOOTINGS.slice(0, 4).reduce((sum, { id }) => {
    const f = model.elements[id];
    if (!f) throw new Error("Missing footing");
    return sum + (measureElement(model.elements, f)?.values["qto.volume"] ?? 0);
  }, 0);
  expect(quantity).toBeCloseTo((26 * 2 + 14 * 2) * 2 * 0.3048 ** 3, 6);
  expect(Object.values(model.elements).filter((e) => e.kind === "sheet" && e.number === "S-531")).toHaveLength(1);
  expect(sheetProof(model, STEM_WALLS_SHEET, { projectName: "Showcase" }).findings).toEqual([]);
});

it("uses S-527's shared strip dimensions and mark without overwriting the type", () => {
  const strip = model.elements[FOUNDATION_TYPES_ELEMENTS.strip];
  const type = model.elements[FOUNDATION_TYPE_IDS.cf];
  if (strip?.kind !== "component" || type?.kind !== "element_type") throw new Error("Missing schedule strip");
  const at = strip.position;
  const face = FOOTING_SURFACE_FACE_ROW.faceAt(strip, model.elements, at);
  expect(foundationDisplayMark(model.elements, strip)).toBe("CF3.0-1.5");
  expect(face?.underside).toBeCloseTo((face?.top ?? 0) - 457.2, 5);
  const changed = { ...type, values: { ...type.values, "struct.footing_thickness_mm": 508 } };
  const elements = { ...model.elements, [type.id]: changed };
  expect(FOOTING_SURFACE_FACE_ROW.faceAt(strip, elements, at)?.underside).toBeCloseTo((face?.top ?? 0) - 508, 5);
  expect(planStemWall(elements, { wallId: "trial", footingId: strip.id, heightMm: 900, thicknessMm: 250 }).ok).toBe(true);
  expect(model.elements[type.id]).toBe(type);
});
