/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase S-505: footings of every kind drawn at their thickness. A strip
 * footing and a turned footing of the general footing class (as an IFC
 * import brings footings in) have a body and a volume from their stated
 * thickness, like the pad.
 */
import { buildSheetSceneFor, elementsAabb, evaluateScheduleV2, fieldProviderRegistry, measureElement, planGraphicsContext, planGraphicsOf, sceneToSvg, sheetProof, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { buildRowSet, validateScheduleDefinition } from "@permitzip/bim-kernel/schedules";
import { createShowcaseDemoModel } from "../src/seed";
import { FOOTING_BODIES_SHEET, FOOTING_BODIES_SCHEDULE_VIEW, FOOTING_BODY_IDS, FOOTING_CONCRETE_SCHEDULE } from "../src/seed/showcase-footing-bodies";

const FT = 304.8;
const IN = 25.4;
const model: ModelState = createShowcaseDemoModel("showcase-s505");
const [pad, strip, turned, lshape] = FOOTING_BODY_IDS as [string, string, string, string];

it("draws each footing from its top of footing down by its thickness", () => {
  const z = (id: string) => {
    const box = elementsAabb(model, [id]);
    return box ? [Math.round(box.min.z), Math.round(box.max.z)] : null;
  };
  expect(z(pad)).toEqual([Math.round(-32 * IN), Math.round(-8 * IN)]);
  expect(z(strip)).toEqual([Math.round(-20 * IN), Math.round(-8 * IN)]);
  expect(z(turned)).toEqual([Math.round(-50 * IN), Math.round(-32 * IN)]);
  // The turned footing's plan box is the 12 × 4 ft block turned 30°.
  const t = elementsAabb(model, [turned])!;
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
  expect(t.max.x - t.min.x).toBeCloseTo(Math.round(12 * FT) * c + Math.round(4 * FT) * s, 0);
});

it("schedules each footing's concrete from its thickness, with a grand total", () => {
  const ctx = { viewId: FOOTING_BODIES_SCHEDULE_VIEW, revision: model.revision, registry: fieldProviderRegistry() };
  expect(validateScheduleDefinition(model, FOOTING_CONCRETE_SCHEDULE, ctx)).toEqual([]);
  const rows = buildRowSet(model, FOOTING_CONCRETE_SCHEDULE, ctx);
  expect(evaluateScheduleV2(rows, FOOTING_CONCRETE_SCHEDULE).elementIds.flat().sort()).toEqual([...FOOTING_BODY_IDS].sort());
  const volume = (id: string) => measureElement(model.elements, model.elements[id]!)?.values["qto.volume"];
  const block = (w: number, d: number, tIn: number) => Math.round(w * FT) * Math.round(d * FT) * Math.round(tIn * IN) * 1e-9;
  expect(volume(pad)).toBeCloseTo(block(6, 6, 24), 9);
  expect(volume(strip)).toBeCloseTo(block(32, 2, 12), 9);
  expect(volume(turned)).toBeCloseTo(block(12, 4, 18), 9);
  const page = sceneToSvg(buildSheetSceneFor(model, FOOTING_BODIES_SHEET, { projectName: "Showcase" }));
  for (const text of ["FOOTING CONCRETE TAKEOFF", "FB-P1", "FB-S1", "FB-T1", "GRAND TOTAL"]) expect(page).toContain(text);
});

it("keeps S-505 labels clear and the full plan and sections inside the printed border", () => {
  expect(sheetProof(model, FOOTING_BODIES_SHEET, { projectName: "Showcase" }).findings).toEqual([]);
});

it("draws every footing's dashed outline on the plan, at its size and turn", () => {
  // In the sheet: each footing is drawn on the plan (and cut in the sections).
  const scene = JSON.stringify(buildSheetSceneFor(model, FOOTING_BODIES_SHEET, { projectName: "Showcase" }));
  for (const id of FOOTING_BODY_IDS) expect(scene).toContain(`"${id}"`);
  const ctx = planGraphicsContext(model, { scale: 48, levelId: "", detail: "medium", drawing: "view" });
  const outline = (el: BimElement) => planGraphicsOf(el, ctx)?.find((g) => g.form === "polyline");
  // The turned footing: its 12 × 4 ft corners turned 30° about its centre, dashed like the pad's.
  const t = model.elements[turned]!;
  if (t.kind !== "component") throw new Error("turned footing");
  const a = Math.PI / 6, hx = t.size.x / 2, hy = t.size.y / 2;
  const corner = (dx: number, dy: number) => ({ x: t.position.x + dx * Math.cos(a) - dy * Math.sin(a), y: t.position.y + dx * Math.sin(a) + dy * Math.cos(a) });
  const g = outline(t);
  expect(g).toMatchObject({ closed: true, pen: "medium", dash: "hidden" });
  const pts = g?.form === "polyline" ? g.points : [];
  [corner(-hx, -hy), corner(hx, -hy), corner(hx, hy), corner(-hx, hy)].forEach((q, i) => {
    expect(pts[i]!.x).toBeCloseTo(q.x, 6);
    expect(pts[i]!.y).toBeCloseTo(q.y, 6);
  });
  expect(outline(model.elements[pad]!)).toMatchObject({ dash: "hidden" });
  // A footing with no thickness has no body, so it draws nothing in plan, as before.
  const s = model.elements[strip]!;
  if (s.kind !== "component") throw new Error("strip footing");
  const bare = { ...s, values: {} } as BimElement;
  expect(planGraphicsOf(bare, { ...ctx, elements: { ...model.elements, [strip]: bare } })).toBeNull();
});

it("measures the L-shaped footing from its outline, not its bounding rectangle", () => {
  const m = measureElement(model.elements, model.elements[lshape]!);
  const sqFt = FT * FT;
  expect(m?.values["qto.area"]).toBeCloseTo((72 * sqFt) / 1e6, 6);
  expect(m?.values["qto.volume"]).toBeCloseTo((72 * sqFt * Math.round(18 * IN)) / 1e9, 6);
  const page = sceneToSvg(buildSheetSceneFor(model, FOOTING_BODIES_SHEET, { projectName: "Showcase" }));
  expect(page).toContain("FB-L1");
});

it("measures the stepped footing as its depth slabs, not one thickness", () => {
  const m = measureElement(model.elements, model.elements["s505-stepped"]!);
  const sqFt = FT * FT;
  // 10 × 4 ft at 18 in. plus the 6 × 4 ft that is a further 6 in. deep.
  const expected = (40 * sqFt * Math.round(18 * IN) + 24 * sqFt * (Math.round(24 * IN) - Math.round(18 * IN))) / 1e9;
  expect(m?.values["qto.volume"]).toBeCloseTo(expected, 6);
  expect(m?.values["qto.area"]).toBeCloseTo((40 * sqFt) / 1e6, 6);
});

it("measures a strip linked to a pad without the part under the pad, and the pad whole", () => {
  // Sizes are stored in whole millimetres: the pad is 1829 × 1829 and the strip 6096 × 610, 305 mm thick.
  const padSide = Math.round(6 * FT);
  const stripW = Math.round(20 * FT);
  const stripD = Math.round(2 * FT);
  const overlapX = 130 * FT + padSide / 2 - (141 * FT - stripW / 2);
  const stripArea = stripW * stripD - overlapX * stripD;
  const strip = measureElement(model.elements, model.elements["s505-butt-strip"]!);
  const pad = measureElement(model.elements, model.elements["s505-butt-pad"]!);
  expect(overlapX).toBeGreaterThan(0.9 * 2 * FT);
  expect(strip?.values["qto.area"]).toBeCloseTo(stripArea / 1e6, 6);
  expect(strip?.values["qto.volume"]).toBeCloseTo((stripArea * Math.round(12 * IN)) / 1e9, 6);
  expect(pad?.values["qto.volume"]).toBeCloseTo((padSide * padSide * Math.round(24 * IN)) / 1e9, 6);
});

describe("S-505 foundation pedestals", () => {
  const ped = require("../src/seed/showcase-footing-bodies") as typeof import("../src/seed/showcase-footing-bodies");
  it("lists both pedestals in their own schedule, with elevations, the footing below and a concrete total", () => {
    const ctx = { viewId: ped.FOOTING_BODIES_PEDESTAL_SCHEDULE_VIEW, revision: model.revision, registry: fieldProviderRegistry() };
    expect(validateScheduleDefinition(model, ped.PEDESTAL_SCHEDULE_DEFINITION, ctx)).toEqual([]);
    const rows = buildRowSet(model, ped.PEDESTAL_SCHEDULE_DEFINITION, ctx);
    expect(evaluateScheduleV2(rows, ped.PEDESTAL_SCHEDULE_DEFINITION).elementIds.flat().sort()).toEqual([...ped.PEDESTAL_IDS].sort());
    const volume = (id: string) => measureElement(model.elements, model.elements[id]!)?.values["qto.volume"];
    expect(volume("s505-ped-sq")).toBeCloseTo(Math.round(24 * IN) ** 3 * 1e-9, 9);
    expect(volume("s505-ped-rd")).toBeCloseTo(Math.PI * (Math.round(24 * IN) / 2) ** 2 * Math.round(24 * IN) * 1e-9, 9);
    const page = sceneToSvg(buildSheetSceneFor(model, FOOTING_BODIES_SHEET, { projectName: "Showcase" }));
    for (const text of ["FOUNDATION PEDESTAL SCHEDULE", "PD-1", "PD-2", "PF-1", "PF-2"]) expect(page).toContain(text);
    // The reinforcing mat belongs to FB-P1. Its ten bars cannot inflate either printed concrete total.
    const bars = Object.values(model.elements).filter((e) => e.id.startsWith("s505-rebar-"));
    expect(bars).toHaveLength(10);
    const printed = page.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(printed).toContain("GRAND TOTAL 496.2 ft³");
    expect(printed).toContain("GRAND TOTAL 14.3 ft³");
  });

  it("keeps pedestals and their pads out of the footing takeoff", () => {
    const ctx = { viewId: FOOTING_BODIES_SCHEDULE_VIEW, revision: model.revision, registry: fieldProviderRegistry() };
    const rows = buildRowSet(model, FOOTING_CONCRETE_SCHEDULE, ctx);
    const ids = evaluateScheduleV2(rows, FOOTING_CONCRETE_SCHEDULE).elementIds.flat();
    for (const id of [...ped.PEDESTAL_IDS, ...ped.PEDESTAL_PAD_IDS]) expect(ids).not.toContain(id);
  });
});
