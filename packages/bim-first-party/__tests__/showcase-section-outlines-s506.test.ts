/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase S-506: steel members drawn with their own cross-section (#923). The angle hangs off its line, the
 * W12X26 is drawn from its real section and keeps its catalogue weight, and the H and cruciform columns are cut in
 * plan as their outlines, turned and off their points as drawn.
 */
import { buildSheetSceneFor, columnSectionPlan, elementsAabb, evaluateScheduleV2, fieldProviderRegistry, measureElement, sceneToSvg, sectionProperties, sheetProof, type ModelState } from "@permitzip/bim-kernel";
import { buildRowSet, validateScheduleDefinition } from "@permitzip/bim-kernel/schedules";
import { STRUCTURAL_FIELD_PROVIDER } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed";
import { OWN_SECTION_TAKEOFF, S506_ANGLE, S506_CROSS, S506_H, S506_W12X26, SECTION_OUTLINES_SCHEDULE_VIEW, SECTION_OUTLINES_SHEET, SECTION_OUTLINE_IDS } from "../src/seed/showcase-section-outlines";

const FT = 304.8;
const IN = 25.4;
const model: ModelState = createShowcaseDemoModel("showcase-s506");
const ids = SECTION_OUTLINE_IDS;

it("draws the angle off its line and the I on it, their tops 10 ft up", () => {
  const box = (id: string) => elementsAabb(model, [id])!;
  const angle = box(ids.angle);
  const beamY = model.elements[ids.angle]!.kind === "beam" ? (model.elements[ids.angle] as { start: { y: number } }).start.y : NaN;
  // The angle's 3 in. leg runs to its line's left (+y, the line runs east) from its heel on the line.
  expect(angle.min.y).toBeCloseTo(beamY, 1);
  expect(angle.max.y).toBeCloseTo(beamY + 3 * IN, 1);
  expect(angle.max.z).toBeCloseTo(Math.round(10 * FT), 1);
  expect(angle.min.z).toBeCloseTo(Math.round(10 * FT) - 4 * IN, 1);
  const w = box(ids.wide);
  expect(w.max.y - w.min.y).toBeCloseTo(6.49 * IN, 0);
  expect(w.max.z - w.min.z).toBeCloseTo(12.2 * IN, 0);
});

it("measures each by its outline's area, and weighs only the one naming a catalogue section", () => {
  const ctx = { viewId: SECTION_OUTLINES_SCHEDULE_VIEW, revision: model.revision, registry: fieldProviderRegistry() };
  expect(validateScheduleDefinition(model, OWN_SECTION_TAKEOFF, ctx)).toEqual([]);
  const rows = buildRowSet(model, OWN_SECTION_TAKEOFF, ctx);
  expect(evaluateScheduleV2(rows, OWN_SECTION_TAKEOFF).elementIds.flat().sort()).toEqual(Object.values(ids).sort());
  const q = (id: string) => measureElement(model.elements, model.elements[id]!)?.values ?? {};
  const area = (pts: Parameters<typeof sectionProperties>[0]) => sectionProperties(pts).areaMm2;
  expect(q(ids.angle)["qto.volume"]).toBeCloseTo((area(S506_ANGLE) * Math.round(12 * FT)) / 1e9, 5);
  expect(q(ids.wide)["qto.volume"]).toBeCloseTo((area(S506_W12X26) * Math.round(20 * FT)) / 1e9, 5);
  expect(q(ids.h)["qto.volume"]).toBeCloseTo((area(S506_H) * Math.round(10 * FT)) / 1e9, 5);
  expect(q(ids.cross)["qto.volume"]).toBeCloseTo((area(S506_CROSS) * Math.round(10 * FT)) / 1e9, 5);
  // W12X26: 26 lb/ft over 20 ft.
  expect(q(ids.wide)["qto.mass"]).toBeCloseTo(26 * 0.45359237 * 20, 0);
  expect(q(ids.angle)["qto.mass"]).toBeUndefined();
  const page = sceneToSvg(buildSheetSceneFor(model, SECTION_OUTLINES_SHEET, { projectName: "Showcase" }));
  for (const text of ["OWN-SECTION STEEL TAKEOFF", "SO-L1", "SO-B1", "SO-C1", "SO-C2", "GRAND TOTAL"]) expect(page).toContain(text);
});

it("cuts each column in plan as its turned outline, where it is drawn", () => {
  const h = model.elements[ids.h]!;
  const cross = model.elements[ids.cross]!;
  if (h.kind !== "column" || cross.kind !== "column") throw new Error("columns");
  const plan = columnSectionPlan(h)!;
  expect(plan).toHaveLength(S506_H.length);
  // The cruciform is drawn 2 in. east of its point: its plan's box is too.
  const c = columnSectionPlan(cross)!;
  const xs = c.map((q) => q.x - cross.position.x);
  expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(2 * IN, 1);
  const scene = JSON.stringify(buildSheetSceneFor(model, SECTION_OUTLINES_SHEET, { projectName: "Showcase" }));
  for (const id of Object.values(ids)) expect(scene).toContain(`"${id}"`);
});

it("keeps S-506's labels clear", () => {
  expect(sheetProof(model, SECTION_OUTLINES_SHEET, { labelsOnly: true }).findings.filter((f) => f.kind === "collision")).toEqual([]);
});

it("shows each beam's own overall width and depth in Properties, read-only, and the angle by its section's name", () => {
  const field = (path: string, id: string) => {
    const el = model.elements[id]!;
    const f = (STRUCTURAL_FIELD_PROVIDER.fields ?? []).find((item) => item.path === path && item.read?.(el, { elements: model.elements }) != null);
    return f ? { value: f.read!(el, { elements: model.elements }), locked: f.writer?.kind === "none" } : null;
  };
  expect(field("width", ids.angle)).toEqual({ value: expect.closeTo(3 * IN, 2), locked: true });
  expect(field("depth", ids.angle)).toEqual({ value: expect.closeTo(4 * IN, 2), locked: true });
  expect(field("width", ids.wide)?.value).toBeCloseTo(6.49 * IN, 1);
  expect(field("depth", ids.wide)?.value).toBeCloseTo(12.2 * IN, 1);
  expect(field("section", ids.angle)?.value).toBe("L4X3X3/8");
  expect(field("section", ids.wide)?.value).toMatch(/W12/);
});
