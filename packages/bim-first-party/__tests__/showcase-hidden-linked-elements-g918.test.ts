/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase G-918: one linked IFC element hidden in a view by its GlobalId. The
 * second view leaves out the Classroom's exterior wall; the Art Room's exterior
 * wall, the same IFC category and type, still prints in both views.
 */
import { linkedContextSolids, validateModel, type ModelState, type ViewElement } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import {
  HIDDEN_LINKED_SHOWCASE_GLOBAL_ID, HIDDEN_LINKED_SHOWCASE_LINK, HIDDEN_LINKED_SHOWCASE_NEIGHBOUR, HIDDEN_LINKED_SHOWCASE_SHEET, HIDDEN_LINKED_SHOWCASE_VIEWS, showcaseHiddenLinkedRows,
} from "../src/seed/showcase-hidden-linked-elements";
import { LINKED_ROOMS_SHOWCASE_SOURCE } from "../src/seed/showcase-linked-rooms";

const model: ModelState = createShowcaseDemoModel("showcase-g918");
const view = (id: string) => model.elements[id] as ViewElement;

it("puts G-918 in the sheet list once, with both views and the table on it", () => {
  expect(model.elements[HIDDEN_LINKED_SHOWCASE_SHEET]).toMatchObject({ kind: "sheet", number: "G-918" });
  expect(Object.values(model.elements).filter((e) => e.kind === "sheet" && Reflect.get(e, "number") === "G-918")).toHaveLength(1);
  const placed = Object.values(model.elements).filter((e) => e.kind === "viewport" && Reflect.get(e, "sheetId") === HIDDEN_LINKED_SHOWCASE_SHEET).map((e) => Reflect.get(e, "viewId"));
  expect(new Set(placed)).toEqual(new Set(Object.values(HIDDEN_LINKED_SHOWCASE_VIEWS)));
});

it("stores the hidden wall on the second view only", () => {
  expect(view(HIDDEN_LINKED_SHOWCASE_VIEWS.both).props?.references?.[HIDDEN_LINKED_SHOWCASE_LINK]?.hiddenElements).toBeUndefined();
  expect(view(HIDDEN_LINKED_SHOWCASE_VIEWS.oneHidden).props?.references?.[HIDDEN_LINKED_SHOWCASE_LINK]?.hiddenElements).toEqual([HIDDEN_LINKED_SHOWCASE_GLOBAL_ID]);
});

it("prints the neighbour of the same category and type, and leaves out only the hidden wall", () => {
  const wall = (id: string) => LINKED_ROOMS_SHOWCASE_SOURCE.elements.find((el) => el.globalId === id)!;
  expect(wall(HIDDEN_LINKED_SHOWCASE_GLOBAL_ID).ifcClass).toBe(wall(HIDDEN_LINKED_SHOWCASE_NEIGHBOUR).ifcClass);
  expect(wall(HIDDEN_LINKED_SHOWCASE_GLOBAL_ID).typeName).toBe(wall(HIDDEN_LINKED_SHOWCASE_NEIGHBOUR).typeName);
  const owners = (id: string) => new Set(linkedContextSolids([LINKED_ROOMS_SHOWCASE_SOURCE], view(id), { min: { x: -1e7, y: -1e7, z: -1e7 }, max: { x: 1e7, y: 1e7, z: 1e7 } }).map((s) => s.owner));
  const both = owners(HIDDEN_LINKED_SHOWCASE_VIEWS.both);
  const hidden = owners(HIDDEN_LINKED_SHOWCASE_VIEWS.oneHidden);
  const owner = (g: string) => `linked:${HIDDEN_LINKED_SHOWCASE_LINK}:${g}`;
  expect(both.has(owner(HIDDEN_LINKED_SHOWCASE_GLOBAL_ID))).toBe(true);
  expect(hidden.has(owner(HIDDEN_LINKED_SHOWCASE_GLOBAL_ID))).toBe(false);
  expect(hidden.has(owner(HIDDEN_LINKED_SHOWCASE_NEIGHBOUR))).toBe(true);
  expect([...both].filter((o) => !hidden.has(o))).toEqual([owner(HIDDEN_LINKED_SHOWCASE_GLOBAL_ID)]);
});

it("tables what each view prints, worked by the same filter", () => {
  const rows = showcaseHiddenLinkedRows();
  expect(rows.filter((r) => r.oneHidden === "Hidden by GlobalId").map((r) => r.globalId)).toEqual([HIDDEN_LINKED_SHOWCASE_GLOBAL_ID]);
  expect(rows.every((r) => r.both === "Prints")).toBe(true);
  expect(rows.find((r) => r.globalId === HIDDEN_LINKED_SHOWCASE_NEIGHBOUR)?.oneHidden).toBe("Prints");
});

it("leaves the model valid", () => {
  expect(validateModel(model).filter((i) => i.elementIds?.some((id) => id.includes("g918")))).toEqual([]);
});
