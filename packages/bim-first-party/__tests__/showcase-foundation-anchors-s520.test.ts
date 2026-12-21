/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase S-520: footings that follow their columns and grid lines, with dimensions that follow the footings.
 * An anchored footing follows in the same edit; a combined footing recorded as supporting two columns and anchored
 * free does not follow either; dimensions keep the element and the point on it.
 */
import { anchorStatus, buildSheetSceneFor, dimensionValues, documentIndex, foundationsOf, sceneToSvg, sheetProof, type ModelState, type ViewElement } from "@permitzip/bim-kernel";
import { Log } from "../../bim-kernel/__tests__/a13a-fixtures";
import { createShowcaseDemoModel } from "../src/seed";
import { FOUNDATION_ANCHORS_DIMENSIONS, FOUNDATION_ANCHORS_PLAN_VIEW, FOUNDATION_ANCHORS_SHEET } from "../src/seed/showcase-foundation-anchors";

const FT = 304.8;
const IN = 25.4;
const model: ModelState = createShowcaseDemoModel("showcase-s520");
const pos = (m: ModelState, id: string) => (m.elements[id] as { position: { x: number; y: number } }).position;

it("starts with each footing where its anchor puts it", () => {
  const c1 = pos(model, "x-c1");
  expect(pos(model, "x-f1").x).toBeCloseTo(c1.x - 18 * IN, 0);
  expect(pos(model, "x-f1").y).toBe(c1.y);
  expect(pos(model, "x-f2")).toEqual(pos(model, "x-c2"));
  expect(anchorStatus(model.elements, "x-f1" as never).state).toBe("attached");
  expect(anchorStatus(model.elements, "x-f3" as never).state).toBe("free");
  expect(foundationsOf(model.elements, "x-c3" as never)).toEqual(["x-f3"]);
  expect(foundationsOf(model.elements, "x-c4" as never)).toEqual(["x-f3"]);
});

it("moves the anchored footings with their column and grid line, and leaves the combined footing", () => {
  const log = new Log(model);
  const c1 = pos(model, "x-c1");
  const f3 = pos(model, "x-f3");
  log.ok({ type: "set_element_placement", elementId: "x-c1", placement: { kind: "point", levelId: "L1", position: { x: c1.x + 1000, y: c1.y + 500 }, offsetMm: 0, rotationDeg: 0 } });
  expect(pos(log.head, "x-f1").x).toBeCloseTo(c1.x + 1000 - 18 * IN, 0);
  expect(pos(log.head, "x-f1").y).toBeCloseTo(c1.y + 500, 6);
  const g2 = log.head.elements["x-g2"];
  if (g2?.kind !== "grid") throw new Error("grid");
  log.ok({ type: "set_element_placement", elementId: "x-g2", placement: { kind: "line", levelId: "L1", start: { x: g2.start.x + 600, y: g2.start.y }, end: { x: g2.end.x + 600, y: g2.end.y }, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" } });
  expect(pos(log.head, "x-f2").x).toBeCloseTo(g2.start.x + 600, 6);
  const c3 = pos(log.head, "x-c3");
  log.ok({ type: "set_element_placement", elementId: "x-c3", placement: { kind: "point", levelId: "L1", position: { x: c3.x + 800, y: c3.y }, offsetMm: 0, rotationDeg: 0 } });
  expect(pos(log.head, "x-f3")).toEqual(f3);
});

it("dimensions follow the footings and read their values", () => {
  const view = model.elements[FOUNDATION_ANCHORS_PLAN_VIEW] as ViewElement;
  const item = (id: string) => documentIndex(model).itemsByOwner.get(FOUNDATION_ANCHORS_PLAN_VIEW)?.find((i) => i.id === id)!;
  const [gridToFooting, width, columnToEdge, edgeToGrid] = FOUNDATION_ANCHORS_DIMENSIONS.map((id) => dimensionValues(model, view, item(id))[0]);
  expect(gridToFooting).toBeCloseTo(18 * IN, 0);
  expect(width).toBeCloseTo(5 * FT, 0);
  // X-F1 extends 48 in. west of the grid and X-C1 extends 8 in. west, leaving 40 in. between the west faces.
  expect(columnToEdge).toBeCloseTo((18 + 30 - 8) * IN, 0);
  expect(edgeToGrid).toBeCloseTo(2.5 * FT, 0);
});

it("draws S-520 with its dimension values and keeps its labels clear", () => {
  const page = sceneToSvg(buildSheetSceneFor(model, FOUNDATION_ANCHORS_SHEET, { projectName: "Showcase" }));
  expect(page).not.toContain("S-507");
  for (const text of ["S-520", "X-F1", "1'-6&quot;", "5'-0&quot;", "3'-4&quot;", "2'-6&quot;"]) expect(page).toContain(text);
  expect(sheetProof(model, FOUNDATION_ANCHORS_SHEET, { labelsOnly: true }).findings.filter((f) => f.kind === "collision")).toEqual([]);
});
