/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase G-910: railings of many pieces keep each piece's shape. SR-1's rail
 * keeps its 30 degree slope; BR-1's pieces turn with it; the sheet holds a
 * plan and two sections, with no lint finding and no overlap with the rest.
 */
import { buildSheetSceneFor, elementsAabb, placedGeometry, sheetProof, validateModel, type ModelState, type PartInstance, type PartTypeElement } from "@permitzip/bim-kernel";
import { LintEngine, DEFAULT_LINT_CONFIG } from "@permitzip/bim-lint";
import { createShowcaseDemoModel } from "../src/seed";
import { RAILING_PIECES_SHEET, RAILING_PIECES_X0, RAILING_PIECES_Y0 } from "../src/seed/showcase-railing-pieces";

const model: ModelState = createShowcaseDemoModel("showcase-g910");
const solidsOf = (id: string) => {
  const part = model.elements[id] as PartInstance;
  return placedGeometry(model.elements[part.typeId] as PartTypeElement, part);
};

it("keeps SR-1's rail on its 30 degree slope, its posts and balusters upright", () => {
  const solids = solidsOf("g910-stair-railing");
  expect(solids.map((s) => s.kind).sort()).toEqual([...Array(7).fill("extrusion"), "lying_extrusion"]);
  const rail = solids.find((s) => s.kind === "lying_extrusion");
  if (rail?.kind !== "lying_extrusion" || !rail.frame) throw new Error("expected a framed lying rail");
  const [ax, ay, az] = rail.frame.x;
  expect(Math.atan2(az, Math.hypot(ax, ay)) * (180 / Math.PI)).toBeCloseTo(30, 6);
  expect(rail.length).toBeCloseTo(3000 / Math.cos(Math.PI / 6), 3);
  // Its box: 3 m along (plus half a post each end), from the floor to the top of the rail at the high end.
  const box = elementsAabb(model, ["g910-stair-railing"])!;
  expect(box.max.x - box.min.x).toBeCloseTo(3050, 0);
  expect(box.min.z).toBeCloseTo(0, 3);
  expect(box.max.z).toBeGreaterThan(1000 + 3000 * Math.tan(Math.PI / 6));
});

it("keeps BR-1's two runs square in the part, and turns them all with it: 30 degrees round", () => {
  const solids = solidsOf("g910-balcony-railing");
  expect(solids).toHaveLength(7);
  const lying = solids.filter((s) => s.kind === "lying_extrusion");
  expect(lying).toHaveLength(4);
  // In the part's own frame a rail and a glass panel run along each of its two runs: east, then north.
  const bearings = lying.map((s) => (s.kind === "lying_extrusion" && s.frame ? Math.round(Math.atan2(s.frame.x[1], s.frame.x[0]) * (180 / Math.PI)) : NaN)).sort((a, b) => a - b);
  expect(bearings).toEqual([0, 0, 90, 90]);
  expect((model.elements["g910-balcony-railing"] as PartInstance).rotationDeg).toBe(30);
  // In the world, the box round its L of pieces turned 30 degrees (not its 2,450 x 1,650 box turned): the far
  // corners are the first rail's ends and the second rail's north end, each 60 wide.
  const box = elementsAabb(model, ["g910-balcony-railing"])!;
  const turned = [[-25, 30], [-25, -30], [2425, -30], [2430, -25], [2430, 1625], [2370, 1625]].map(([x, y]) => [x! * Math.cos(Math.PI / 6) - y! * Math.sin(Math.PI / 6), x! * Math.sin(Math.PI / 6) + y! * Math.cos(Math.PI / 6)] as const);
  const span = (i: 0 | 1) => Math.max(...turned.map((p) => p[i])) - Math.min(...turned.map((p) => p[i]));
  expect(box.max.x - box.min.x).toBeCloseTo(span(0), 0);
  expect(box.max.y - box.min.y).toBeCloseTo(span(1), 0);
});

it("holds the plan, the two sections and the note on G-910, its labels clear", () => {
  const scene = JSON.stringify(buildSheetSceneFor(model, RAILING_PIECES_SHEET, { projectName: "Showcase" }));
  for (const text of ["G-910", "RAILINGS OF MANY PIECES"]) expect(scene).toContain(text);
  expect(sheetProof(model, RAILING_PIECES_SHEET, { labelsOnly: true }).findings.filter((f) => f.kind === "collision")).toEqual([]);
});

it("adds no model problems: no lint finding on any G-910 element or the sheet, and nothing invalid", () => {
  const engine = new LintEngine();
  engine.build(model, []);
  const g910 = (ids: readonly string[]) => ids.some((id) => id.startsWith("g910-") || id === RAILING_PIECES_SHEET);
  const findings = engine.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" }, projectName: "Showcase" }).filter((f) => g910(f.elementIds));
  expect(findings.map((f) => `${f.rule}: ${f.message}`)).toEqual([]);
  expect(validateModel(model).filter((i) => g910(i.elementIds ?? []))).toEqual([]);
});

it("sits near the rest of the Showcase and keeps clear of it", () => {
  const near = (p: { x: number; y: number } | undefined) => !!p && typeof p.x === "number" && p.x > RAILING_PIECES_X0 - 2000 && p.x < RAILING_PIECES_X0 + 6000 && p.y > RAILING_PIECES_Y0 - 2000 && p.y < RAILING_PIECES_Y0 + 6000;
  const others = Object.values(model.elements).filter((el) => {
    if (el.id.startsWith("g910-")) return false;
    const r = el as { position?: { x: number; y: number }; outline?: readonly { x: number; y: number }[]; start?: { x: number; y: number }; end?: { x: number; y: number } };
    return [r.position, r.start, r.end, ...(r.outline ?? [])].some(near);
  });
  expect(others.map((el) => el.id)).toEqual([]);
});
