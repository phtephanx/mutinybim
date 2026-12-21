/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase A-1096: a fountain basin and its sump pit set below Level 1. The
 * 3D view fitted to their floors reaches below the pit floor (a slab counts
 * down its thickness), so the basin and pit print; the model's default 3D box
 * reaches a foot past its deepest body, not a foot under Level 1.
 *
 * Fails on the previous code: the slabs were measured at Level 1, so the
 * fitted box started at Level 1 and printed none of the basin (a box from
 * Level 1 up prints nothing here), and the default box stopped a foot under
 * Level 1.
 */
import { boxAabb, boxFromAabb, buildSheetSceneFor, buildViewScene, elementsAabb, freezeElements, isKind, modelAabb, sceneToSvg, sheetProof, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { SUNKEN_BASIN_3D, SUNKEN_BASIN_FLOOR, SUNKEN_DECK, SUNKEN_BASIN_GROUP, SUNKEN_BASIN_SHEET, SUNKEN_PIT_BOTTOM_MM, SUNKEN_PIT_FLOOR } from "../src/seed/showcase-sunken-basin";

const FT = 304.8;
const model: ModelState = createShowcaseDemoModel("showcase-a1096");

function box3d() {
  const v = model.elements[SUNKEN_BASIN_3D];
  if (!v || !isKind(v, "view") || !v.props?.cropBox3d) throw new Error("A-1096 has no 3D box");
  return boxAabb(v.props.cropBox3d);
}

it("fits the 3D view's box from below the sump pit floor, around every body of the basin", () => {
  const box = box3d();
  expect(box.min.z).toBeLessThanOrEqual(-SUNKEN_PIT_BOTTOM_MM);
  expect(box.max.z).toBeGreaterThanOrEqual(0);
  // Every body of the basin and the pit (the deck around them reaches past the fitted box in plan).
  const ids = Object.values(model.elements).filter((el) => el.groupId === SUNKEN_BASIN_GROUP && el.id !== SUNKEN_DECK).map((el) => String(el.id));
  expect(ids).toEqual(expect.arrayContaining([SUNKEN_BASIN_FLOOR, SUNKEN_PIT_FLOOR]));
  for (const id of ids) {
    const b = elementsAabb(model, [id]);
    if (!b) throw new Error(`${id} has no extent`);
    expect(b.min.z).toBeGreaterThanOrEqual(box.min.z);
    expect(b.max.z).toBeLessThanOrEqual(box.max.z);
    expect(b.min.x).toBeGreaterThanOrEqual(box.min.x);
    expect(b.max.x).toBeLessThanOrEqual(box.max.x);
    expect(b.min.y).toBeGreaterThanOrEqual(box.min.y);
    expect(b.max.y).toBeLessThanOrEqual(box.max.y);
  }
  // The pit floor is measured down its thickness.
  expect(elementsAabb(model, [SUNKEN_PIT_FLOOR])?.min.z).toBeCloseTo(-SUNKEN_PIT_BOTTOM_MM, 0);
});

it("prints the basin and pit walls in the 3D view, and states the model's default box", () => {
  const lines = (m: ModelState) => buildViewScene(m, SUNKEN_BASIN_3D).scene.primitives.filter((pr) => pr.kind === "line").length;
  // The basin and pit walls print in the fitted 3D view (nothing else stands in its box)...
  expect(lines(model)).toBeGreaterThan(0);
  const without: Record<string, BimElement> = { ...model.elements };
  for (const [id, el] of Object.entries(without)) if (el.groupId === SUNKEN_BASIN_GROUP) delete without[id];
  expect(lines({ ...model, elements: freezeElements(without) })).toBe(0);
  // ...and none of them would in a box starting at Level 1.
  const view = model.elements[SUNKEN_BASIN_3D];
  if (!view || !isKind(view, "view")) throw new Error("A-1096 has no 3D view");
  const box = box3d();
  const fromLevel = { ...view, props: { ...view.props, cropBox3d: boxFromAabb({ min: { ...box.min, z: 0 }, max: { ...box.max, z: box.max.z + 4000 } }) } };
  const fromLevelElements: Record<string, BimElement> = { ...model.elements, [SUNKEN_BASIN_3D]: fromLevel };
  // Printed 3D views draw floor slabs as solids, and the deck's top lies on Level 1, the bottom of this box:
  // only the deck's top, cut to the box, prints (its four edges). Without the deck, nothing prints.
  expect(lines({ ...model, elements: freezeElements(fromLevelElements) })).toBe(4);
  const withoutDeck = Object.fromEntries(Object.entries(fromLevelElements).filter(([id]) => id !== SUNKEN_DECK));
  expect(lines({ ...model, elements: freezeElements(withoutDeck) })).toBe(0);
  const fallback = modelAabb(model);
  expect(fallback.min.z).toBeLessThan(-FT);
  // Notes print their spaces as no-break spaces.
  const page = sceneToSvg(buildSheetSceneFor(model, SUNKEN_BASIN_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
  expect(page).toContain("3D VIEWS REACH WHAT IS SET BELOW THE LEVEL");
  expect(page).toContain("A-1096");
});

it("keeps A-1096's labels clear", () => {
  expect(sheetProof(model, SUNKEN_BASIN_SHEET, { labelsOnly: true }).findings.filter((f) => f.kind === "collision")).toEqual([]);
});
