/**
 * @jest-environment node
 *
 * Sheet A-1093: a raised deck with a light well cut through it, a closed
 * picket railing all the way round the deck and a closed glass guard round
 * the well. The schedules give the deck's net area (outline less
 * the well, as `qto.area` and `building.planArea` read it) and each closed
 * railing's length and posts.
 */
import { buildSheetSceneFor, evaluateScheduleV2, fieldProviderRegistry, measuredPlanRings, measuredValue, polygonAreaAndCentroid, sceneToSvg, sheetProof, storedViewportOverhangs } from "@permitzip/bim-kernel";
import { buildRowSet, validateScheduleDefinition } from "@permitzip/bim-kernel/schedules";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { asRailing, railingSpec } from "@permitzip/bim-pack-architecture";
import { createShowcaseDemoModel } from "../src/seed";
import { showcaseInUnits } from "../src/seed/showcase";
import { DECK_AREA_SCHEDULE, DECK_LOOP_AREA_VIEW, DECK_LOOP_GROUP, DECK_LOOP_IDS, DECK_LOOP_RAILINGS_VIEW, DECK_LOOP_SHEET, DECK_RAILING_SCHEDULE } from "../src/seed/showcase-deck-loop";

const FT = 304.8;
const model = createShowcaseDemoModel();

it("draws A-1093 in its own group, hidden elsewhere, with every viewport on the page", () => {
  expect(model.elements[DECK_LOOP_SHEET]).toMatchObject({ kind: "sheet", number: "A-1093" });
  expect(Object.values(model.elements).filter((e) => e.kind === "sheet" && (e as { number?: string }).number === "A-1093")).toHaveLength(1);
  expect(model.elements[DECK_LOOP_GROUP]).toMatchObject({ entry: { defaultVisibility: "hide" } });
  expect(storedViewportOverhangs(model, ["vp-a1093-plan", "vp-a1093-deck-area", "vp-a1093-railings"])).toEqual([]);
  expect(sheetProof(model, DECK_LOOP_SHEET, { labelsOnly: true }).findings.filter((f) => f.kind === "collision")).toEqual([]);
});

it("nets the light well out of the deck's area: 504 SF outline, 444 SF net", () => {
  const net = measuredValue(model.elements, DECK_LOOP_IDS.deck, "qto.area")!;
  expect(net / (FT * FT) * 1e6).toBeCloseTo(444, 0);
  const ctx = { viewId: DECK_LOOP_AREA_VIEW, revision: model.revision, registry: fieldProviderRegistry() };
  expect(validateScheduleDefinition(model, DECK_AREA_SCHEDULE, ctx)).toEqual([]);
  const result = evaluateScheduleV2(buildRowSet(model, DECK_AREA_SCHEDULE, ctx), DECK_AREA_SCHEDULE);
  expect(result.elementIds.flat()).toEqual([DECK_LOOP_IDS.deck]);
  const deck = model.elements[DECK_LOOP_IDS.deck]!;
  const rings = measuredPlanRings(deck)!;
  const gross = polygonAreaAndCentroid(rings.outline).areaMm2;
  expect(gross / FT ** 2).toBeCloseTo(504, 0);
  expect((gross - rings.netAreaMm2) / FT ** 2).toBeCloseTo(60, 0);
});

it("runs each railing all the way round as one closed loop, a post at every corner", () => {
  const spec = (id: string) => railingSpec(asRailing(model.elements[id]!)!, model.elements);
  const fence = spec(DECK_LOOP_IDS.fence);
  const well = spec(DECK_LOOP_IDS.wellGuard);
  expect(fence).toMatchObject({ closed: true, style: "picket" });
  expect(fence.lengthMm / FT).toBeCloseTo(92, 6);
  // Corners 4; 28 ft sides take 4 more posts each at ≤ 6 ft, 18 ft sides 2 each.
  expect(fence.postCount).toBe(4 + 4 + 2 + 4 + 2);
  expect(well).toMatchObject({ closed: true, style: "glass" });
  expect(well.lengthMm / FT).toBeCloseTo(32, 6);
  const ctx = { viewId: DECK_LOOP_RAILINGS_VIEW, revision: model.revision, registry: fieldProviderRegistry() };
  expect(validateScheduleDefinition(model, DECK_RAILING_SCHEDULE, ctx)).toEqual([]);
  const result = evaluateScheduleV2(buildRowSet(model, DECK_RAILING_SCHEDULE, ctx), DECK_RAILING_SCHEDULE);
  expect(result.elementIds.flat().sort()).toEqual([DECK_LOOP_IDS.fence, DECK_LOOP_IDS.wellGuard].sort());
  expect(well.postCount).toBe(6);
  const page = sceneToSvg(buildSheetSceneFor(model, DECK_LOOP_SHEET, { projectName: "Showcase" }));
  for (const text of ["A-1093 DECK AREA", "A-1093 DECK RAILINGS", "A1093 GR-1", "A1093 GR-2", "AREA (LESS HOLES)"]) expect(page).toContain(text);
});

it("prints live schedule values in both unit systems", () => {
  for (const m of [model, showcaseInUnits(model, "metric")]) {
    expect(sheetProof(m, DECK_LOOP_SHEET, { projectName: "Showcase" }).counts.unit_leak).toBe(0);
    const page = sceneToSvg(buildSheetSceneFor(m, DECK_LOOP_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(page).toContain(m === model ? "444 ft²" : "41.2 m²");
    for (const length of m === model ? ["92'-0", "32'-0"] : ["28 042 mm", "9 754 mm"]) expect(page).toContain(length);
    expect(page).toContain(">16<");
    expect(page).toContain(">6<");
    if (m !== model) expect(page).not.toMatch(/\b(?:SF|LF)\b/);
  }
});

it("raises no guard or railing finding on the deck: its edges and the well are guarded", () => {
  const findings = withModelStatePacks(model, () => {
    const engine = new LintEngine();
    engine.build(model, []);
    return engine.check({ config: DEFAULT_LINT_CONFIG, ids: Object.values(DECK_LOOP_IDS) });
    // The campus setback finding lists every far-off witness footprint (A-1080's decks too); it is not about the deck.
  }).filter((f) => f.rule !== "civil.setback_encroachment" && f.elementIds.some((id) => String(id).startsWith("a1093-")));
  expect(findings.map((f) => `${f.rule} ${f.severity} ${f.message}`)).toEqual([]);
});
