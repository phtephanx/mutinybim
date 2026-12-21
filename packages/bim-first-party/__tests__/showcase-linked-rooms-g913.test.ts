/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase G-913: an architect's linked IFC as a script reads it. Rooms keep their number and name and are measured
 * on their own outline; walls, windows and doors keep what the file states about the envelope.
 */
import { extractLinkedOpenings, extractLinkedSpaces, validateModel, type ModelState } from "@permitzip/bim-kernel";
import { modelSliceSchema } from "@permitzip/bim-script";
import { createShowcaseDemoModel } from "../src/seed";
import {
  LINKED_ROOMS_SHOWCASE_SHEET, LINKED_ROOMS_SHOWCASE_SOURCE, LINKED_ROOMS_SHOWCASE_VIEWS, showcaseLinkedEnvelopeRows, showcaseLinkedRoomRows,
} from "../src/seed/showcase-linked-rooms";

const model: ModelState = createShowcaseDemoModel("showcase-g913");
const rowsOf = (viewId: string) =>
  Reflect.get(Reflect.get(Reflect.get(Reflect.get(model.elements[viewId] ?? {}, "props") ?? {}, "scheduleV2") ?? {}, "source") ?? {}, "rows") as Record<string, string>[];

it("puts G-913 in the sheet list once, with both tables on it", () => {
  expect(model.elements[LINKED_ROOMS_SHOWCASE_SHEET]).toMatchObject({ kind: "sheet", number: "G-913", title: "LINKED ROOM DATA" });
  expect(Object.values(model.elements).filter((e) => e.kind === "sheet" && Reflect.get(e, "number") === "G-913")).toHaveLength(1);
  const placed = Object.values(model.elements).filter((e) => e.kind === "viewport" && Reflect.get(e, "sheetId") === LINKED_ROOMS_SHOWCASE_SHEET).map((e) => Reflect.get(e, "viewId"));
  expect(new Set(placed)).toEqual(new Set(Object.values(LINKED_ROOMS_SHOWCASE_VIEWS)));
});

it("schedules each linked room by number and name on its own outline", () => {
  const rows = rowsOf(LINKED_ROOMS_SHOWCASE_VIEWS.rooms);
  expect(rows).toEqual(showcaseLinkedRoomRows());
  expect(rows).toEqual([
    { number: "101", name: "Classroom", storey: "Level 1", area: "27.0", boxArea: "36.0", corners: "6", outline: "mesh", occupancy: "Education", occupants: "24" },
    { number: "102", name: "Storage", storey: "Level 1", area: "9.0", boxArea: "9.0", corners: "4", outline: "mesh", occupancy: "", occupants: "" },
    { number: "103", name: "Art Room", storey: "Level 1", area: "27.0", boxArea: "36.0", corners: "6", outline: "mesh", occupancy: "Education", occupants: "20" },
    { number: "104", name: "Kiln Room", storey: "Level 1", area: "9.0", boxArea: "9.0", corners: "4", outline: "mesh", occupancy: "", occupants: "" },
  ]);
  // The four rooms cover the two 6 m modules exactly once. Their boxes count each small room twice.
  expect(rows.reduce((sum, row) => sum + Number(row.area), 0)).toBe(72);
  expect(rows.reduce((sum, row) => sum + Number(row.boxArea), 0)).toBe(90);
});

it("lists walls, windows and doors with what the file states, and the wall each opening is in", () => {
  const rows = rowsOf(LINKED_ROOMS_SHOWCASE_VIEWS.envelope);
  expect(rows).toEqual(showcaseLinkedEnvelopeRows());
  expect(rows).toHaveLength(8);
  expect(rows).toContainEqual({
    element: "Wall", name: "Basic Wall:Exterior - Brick on Block:1000", type: "Exterior - Brick on Block", external: "Yes", uValue: "0.35", shgc: "", host: "", hostFrom: "",
  });
  expect(rows).toContainEqual({
    element: "Wall", name: "Basic Wall:Interior - Partition:3000", type: "Interior - Partition", external: "No", uValue: "", shgc: "", host: "", hostFrom: "",
  });
  expect(rows).toContainEqual({
    element: "Window", name: "Fixed:1200 x 1500:5000", type: "Fixed 1200 x 1500", external: "Yes", uValue: "1.80", shgc: "0.40",
    host: "Basic Wall:Exterior - Brick on Block:1000", hostFrom: "The file",
  });
  expect(rows).toContainEqual({
    element: "Door", name: "Single Flush:900 x 2100:7000", type: "Single Flush 900 x 2100", external: "No", uValue: "", shgc: "",
    host: "Basic Wall:Interior - Partition:3000", hostFrom: "The file",
  });
});

it("carries an index a script's slice accepts whole", () => {
  expect(modelSliceSchema.shape.linkedSources.parse([LINKED_ROOMS_SHOWCASE_SOURCE])).toEqual([LINKED_ROOMS_SHOWCASE_SOURCE]);
  expect(extractLinkedSpaces([LINKED_ROOMS_SHOWCASE_SOURCE]).every((room) => room.footprintSource === "mesh")).toBe(true);
  expect(extractLinkedOpenings([LINKED_ROOMS_SHOWCASE_SOURCE]).every((opening) => opening.hostSource === "ifc")).toBe(true);
});

it("leaves the model valid", () => {
  const issues = validateModel(model).filter((i) => i.elementIds?.some((id) => id.includes("g913")));
  expect(issues).toEqual([]);
});
