/**
 * @jest-environment node
 *
 * Sheet A-1110: a stucco pavilion's facade trim, each piece one profile swept along a path
 * (`architecture.sweep`): a cornice all the way round its outside faces as one closed loop, a sill course under
 * the south windows and a half-round ridge cap, on a clay barrel tile gable roof, and a fountain basin's curb swept
 * round a ring of 40 corners as one sweep (a path that long travels as plan geometry), with a picket rail on the curb
 * round the same 40 corners as one closed railing, and a round bead along the curb's inside foot whose section is a
 * circle of 128 corners, sent whole as one value longer than 400 characters. The trim schedule reads each sweep's length and section; the 3D
 * body is the kernel's mitred sweep.
 */
import { buildSheetSceneFor, evaluateScheduleV2, fieldProviderRegistry, sceneToSvg, sheetProof, storedViewportOverhangs } from "@permitzip/bim-kernel";
import { buildRowSet, validateScheduleDefinition } from "@permitzip/bim-kernel/schedules";
import { SWEEP_KIND_ROW, SWEEP_SECTION_MAX_LENGTH, asRailing, asSweep, encodeRailingPath, encodeSweepPoints, railingClassParts, railingSpec, sweepLengthMm, sweepSectionSize } from "@permitzip/bim-pack-architecture";
import { SWEEP_SECTION_MAX_CORNERS } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import { showcaseInUnits } from "../src/seed/showcase";
import { MEDITERRANEAN_GROUP, MEDITERRANEAN_IDS, MEDITERRANEAN_SHEET, MEDITERRANEAN_TRIM_SCHEDULE, MEDITERRANEAN_VIEWS } from "../src/seed/showcase-mediterranean-facade";

const FT = 304.8;
const model = createShowcaseDemoModel();

it("draws A-1110 in its own group, hidden elsewhere, with every viewport on the page", () => {
  expect(model.elements[MEDITERRANEAN_SHEET]).toMatchObject({ kind: "sheet", number: "A-1110" });
  expect(Object.values(model.elements).filter((e) => e.kind === "sheet" && (e as { number?: string }).number === "A-1110")).toHaveLength(1);
  expect(model.elements[MEDITERRANEAN_GROUP]).toMatchObject({ entry: { defaultVisibility: "hide" } });
  expect(storedViewportOverhangs(model, ["vp-a1110-south", "vp-a1110-axon", "vp-a1110-plan", "vp-a1110-trim"])).toEqual([]);
  expect(sheetProof(model, MEDITERRANEAN_SHEET, { labelsOnly: true }).findings.filter((f) => f.kind === "collision")).toEqual([]);
});

it("runs the cornice round all four outside faces as one closed sweep, and the sill course and ridge cap straight", () => {
  const cornice = asSweep(model.elements[MEDITERRANEAN_IDS.cornice]!)!;
  // 24 x 16 ft centrelines, 8 in. walls: the outside faces are 24'-8" x 16'-8".
  expect(cornice.points).toHaveLength(5);
  expect(sweepLengthMm(cornice) / FT).toBeCloseTo(2 * (24 + 8 / 12) + 2 * (16 + 8 / 12), 2);
  expect(sweepLengthMm(asSweep(model.elements[MEDITERRANEAN_IDS.sillCourse]!)!) / FT).toBeCloseTo(24 + 8 / 12, 2);
  expect(sweepLengthMm(asSweep(model.elements[MEDITERRANEAN_IDS.ridgeCap]!)!) / FT).toBeCloseTo(27, 6);
  expect((model.elements[MEDITERRANEAN_IDS.roof] as { values?: Record<string, unknown> }).values?.["material.id"]).toBe("architecture.clay_barrel_tile");
});

it("runs the fountain basin's curb round all 40 corners of its ring as one closed sweep", () => {
  const curb = asSweep(model.elements[MEDITERRANEAN_IDS.basin]!)!;
  expect(curb.points).toHaveLength(41);
  expect(curb.points![40]).toEqual(curb.points![0]);
  // Its inside face: a 40-gon inscribed in a 1'-6" circle.
  expect(sweepLengthMm(curb) / FT).toBeCloseTo(40 * 2 * 1.5 * Math.sin(Math.PI / 40), 2);
  expect((curb.values as Record<string, unknown>)["architecture.sweep_path"]).toBeUndefined();
  const body = SWEEP_KIND_ROW.solid!(model.elements[MEDITERRANEAN_IDS.basin]!, { elements: model.elements, floorMm: 0 });
  if (body?.form !== "mesh") throw new Error("no basin body");
  expect(body.convex?.length).toBeGreaterThanOrEqual(40);
});

it("stands a picket rail on the basin's curb, one closed railing round the same 40 corners", () => {
  const rail = asRailing(model.elements[MEDITERRANEAN_IDS.basinRail]!)!;
  expect(rail.points).toHaveLength(41);
  expect(rail.points![40]).toEqual(rail.points![0]);
  // Its path travels as plan geometry: as text it would not fit the 400 characters a value holds.
  expect(rail.values?.["architecture.railing_path"]).toBeUndefined();
  expect(encodeRailingPath(rail.points!).length).toBeGreaterThan(400);
  const spec = railingSpec(rail, model.elements);
  // On the middle of the 6 in. curb's 18 in. top: a 40-gon inscribed in a 1'-9" circle, a post at every corner.
  expect(spec).toMatchObject({ closed: true, style: "picket", heightMm: Math.round(2 * FT), baseOffsetMm: 18 * 25.4, postCount: 40 });
  expect(spec.lengthMm / FT).toBeCloseTo(40 * 2 * 1.75 * Math.sin(Math.PI / 40), 2);
  expect(railingClassParts(model.elements[MEDITERRANEAN_IDS.basinRail]!, { elements: model.elements, floorMm: 0 } as never)?.length).toBeGreaterThan(40);
  const page = sceneToSvg(buildSheetSceneFor(model, MEDITERRANEAN_SHEET, { projectName: "Showcase" }));
  expect(page).toContain("BR-1");
});

it("runs a round bead of 128 corners along the curb's inside foot, its section too long for an undeclared value", () => {
  const bead = asSweep(model.elements[MEDITERRANEAN_IDS.basinBead]!)!;
  expect(bead.sectionOutline).toHaveLength(SWEEP_SECTION_MAX_CORNERS);
  expect(bead.points).toHaveLength(41);
  // Its section as the command carried it: longer than 400 characters, within what the sweep declares.
  const text = encodeSweepPoints(bead.sectionOutline);
  expect(text.length).toBeGreaterThan(400);
  expect(text.length).toBeLessThanOrEqual(SWEEP_SECTION_MAX_LENGTH);
  expect((bead.values as Record<string, unknown>)["architecture.sweep_section"]).toBeUndefined();
  // 4 in. round, inside the ring: it runs round the curb's 40 corners, so it is a little shorter than the curb.
  const size = sweepSectionSize(bead);
  expect(size.widthMm / 25.4).toBeCloseTo(4, 1);
  expect(size.heightMm / 25.4).toBeCloseTo(4, 1);
  expect(sweepLengthMm(bead)).toBeCloseTo(sweepLengthMm(asSweep(model.elements[MEDITERRANEAN_IDS.basin]!)!), 6);
  const body = SWEEP_KIND_ROW.solid!(model.elements[MEDITERRANEAN_IDS.basinBead]!, { elements: model.elements, floorMm: 0 });
  if (body?.form !== "mesh") throw new Error("no bead body");
  expect(body.convex?.length).toBeGreaterThanOrEqual(40);
  // It stays inside the curb: every point of it is nearer the basin's centre than the curb's inside face.
  const centre = { x: 440_000 + 12 * FT, y: -440_000 - 2.75 * FT };
  const radii = Array.from({ length: body.positionsMm.length / 3 }, (_, i) => Math.hypot(body.positionsMm[3 * i]! - centre.x, body.positionsMm[3 * i + 1]! - centre.y));
  expect(Math.max(...radii)).toBeLessThan(1.5 * FT);
});

it("gives each sweep a closed 3D body that projects out of the faces, with convex pieces for clash checks", () => {
  const elementSolid = (el: (typeof model.elements)[string], ctx: { elements: typeof model.elements; floorMm: number }) => SWEEP_KIND_ROW.solid!(el, ctx);
  {
    for (const id of [MEDITERRANEAN_IDS.cornice, MEDITERRANEAN_IDS.sillCourse, MEDITERRANEAN_IDS.ridgeCap, MEDITERRANEAN_IDS.basin, MEDITERRANEAN_IDS.basinBead]) {
      const solid = elementSolid(model.elements[id]!, { elements: model.elements, floorMm: 0 });
      expect(solid?.form).toBe("mesh");
      if (solid?.form !== "mesh") continue;
      expect(solid.convex?.length).toBeGreaterThan(0);
    }
    // The cornice reaches 10 in. past the south face (y = -4 in.) and hangs 12 in. below its 10 ft top.
    const cornice = elementSolid(model.elements[MEDITERRANEAN_IDS.cornice]!, { elements: model.elements, floorMm: 0 });
    if (cornice?.form !== "mesh") throw new Error("no cornice body");
    const ys = cornice.positionsMm.filter((_, i) => i % 3 === 1);
    const zs = cornice.positionsMm.filter((_, i) => i % 3 === 2);
    const southFace = -440_000 - (4 * 25.4);
    expect(Math.min(...ys)).toBeCloseTo(southFace - 10 * 25.4, 0);
    expect(Math.max(...zs)).toBeCloseTo(120 * 25.4, 0);
    expect(Math.min(...zs)).toBeCloseTo(108 * 25.4, 0);
  }
});

it("schedules each sweep's length and section, in both unit systems", () => {
  const ctx = { viewId: MEDITERRANEAN_VIEWS.trim, revision: model.revision, registry: fieldProviderRegistry() };
  expect(validateScheduleDefinition(model, MEDITERRANEAN_TRIM_SCHEDULE, ctx)).toEqual([]);
  const result = evaluateScheduleV2(buildRowSet(model, MEDITERRANEAN_TRIM_SCHEDULE, ctx), MEDITERRANEAN_TRIM_SCHEDULE);
  expect(result.elementIds.flat().sort()).toEqual([MEDITERRANEAN_IDS.basin, MEDITERRANEAN_IDS.basinBead, MEDITERRANEAN_IDS.cornice, MEDITERRANEAN_IDS.ridgeCap, MEDITERRANEAN_IDS.sillCourse].sort());
  for (const m of [model, showcaseInUnits(model, "metric")]) {
    expect(sheetProof(m, MEDITERRANEAN_SHEET, { projectName: "Showcase" }).counts.unit_leak).toBe(0);
    const page = sceneToSvg(buildSheetSceneFor(m, MEDITERRANEAN_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    for (const text of ["A-1110 FACADE TRIM", "CR-1", "SC-1", "RC-1", "BF-1", "BF-2"]) expect(page).toContain(text);
    for (const length of m === model ? ["82'-8", "24'-8", "27'-0", "9'-5"] : ["25 197 mm", "8 230 mm", "2 870 mm"]) expect(page).toContain(length);
  }
});
