/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
/**
 * Showcase S-503: the precast bay's beam concrete from the takeoff. Two tie
 * beams drawn as plain beams whose type names RB24/16 are measured by that
 * section, like the bay's classed precast members; the schedule lists every
 * beam with the precast material (including the ramp), each with its concrete volume in the model's units, and totals them.
 */
import { COLUMN_RESECTION_IDS } from "../src/seed/showcase-column-resection";
import { buildSheetSceneFor, evaluateScheduleV2, fieldProviderRegistry, measureElement, measureRuleFor, sceneToSvg, sheetProof, type ModelState } from "@permitzip/bim-kernel";
import { buildRowSet, validateScheduleDefinition } from "@permitzip/bim-kernel/schedules";
import { doubleTeeOfWidth, precastSectionById, structuralLoadPath, type PrecastSection } from "@permitzip/bim-pack-structural";
import { to } from "@permitzip/bim-units";
import { SHOWCASE_LOAD_PATH_WARNINGS } from "./showcase-precast-weights";
import { createShowcaseDemoModel } from "../src/seed";
import { BEAM_CONCRETE_SCHEDULE, BEAM_CONCRETE_SCHEDULE_VIEW, BEAM_CONCRETE_SHEET, TIE_BEAM_IDS } from "../src/seed/showcase-beam-concrete";
import { PRECAST_ELEMENT_IDS } from "../src/seed/showcase-precast";
import { DOUBLE_TEE_TROUGH_IDS } from "../src/seed/showcase-double-tee-trough";
import { WALL_HEAD_GAP_IDS } from "../src/seed/showcase-wall-head-gap";
import { SHOWCASE_PRECAST_BAY_IDS } from "../src/seed/showcase-precast-bearing";

const FT = 304.8;
const M3_PER_YD3 = 0.764554857984;
const FT3 = 0.028316846592;
const model: ModelState = createShowcaseDemoModel("showcase-s503");
const bayBeams = PRECAST_ELEMENT_IDS.filter((id) => model.elements[id]?.kind === "beam");

it("measures the plain tie beams by the section their type names", () => {
  const rb = to(precastSectionById("RB24/16")!.area, "m2");
  for (const id of TIE_BEAM_IDS) {
    const el = model.elements[id]!;
    expect(el).toMatchObject({ kind: "beam", typeId: "type-s501-rb24-16" });
    // A plain beam: recognised as struct.beam, not the precast or steel class.
    expect((el as { classId?: string }).classId ?? "struct.beam").toBe("struct.beam");
    expect(measureRuleFor(model.elements, el)?.id).toBe("struct.beam_named_section");
    expect(measureElement(model.elements, el)!.values["qto.volume"]).toBeCloseTo(rb * 36 * FT * 1e-3, 9);
  }
});

it("schedules every precast beam's volume with a grand total, and no steel", () => {
  const ctx = { viewId: BEAM_CONCRETE_SCHEDULE_VIEW, revision: model.revision, registry: fieldProviderRegistry() };
  expect(validateScheduleDefinition(model, BEAM_CONCRETE_SCHEDULE, ctx)).toEqual([]);
  const rows = buildRowSet(model, BEAM_CONCRETE_SCHEDULE, ctx);
  const result = evaluateScheduleV2(rows, BEAM_CONCRETE_SCHEDULE);
  // S-603's two 12DT34 tees (jet fans in their troughs), A-202's 12DT34 over a partition and S-601's IT-3 through beam pocket BP-1 are precast beams too.
  const ids = [...bayBeams, ...TIE_BEAM_IDS, "ramp-dt-1", "ramp-dt-2", "ramp-sp-s", "ramp-sp-n", ...Object.values(DOUBLE_TEE_TROUGH_IDS.tees), WALL_HEAD_GAP_IDS.tee, SHOWCASE_PRECAST_BAY_IDS.pocketGirder, COLUMN_RESECTION_IDS["RS-IT1"]];
  expect(result.elementIds.flat().sort()).toEqual([...ids].sort());
  // The column follows the model's units (ft³ on the imperial Showcase, m³ on a metric one).
  expect(rows.columns.find((c) => c.id === "qto.volume")).toMatchObject({ quantityKind: "volume" });
  // 3 × 12DT30 × 60 ft + L42/24 and IT42/24 × 36 ft + 2 × SP72/8 × 62 ft + 2 × RB24/16 × 36 ft.
  const a = (id: string) => to(precastSectionById(id)!.area, "m2");
  const bay = (3 * a("12DT30") * 60 + (a("L42/24") + a("IT42/24")) * 36 + 2 * a("SP72/8") * 62 + 2 * a("RB24/16") * 36) * FT * 1e-3;
  // The ramp has plumb profiles. Its 59.5 ft plan run snaps to whole mm.
  // The ramp's field-topped 12DT30+3s, DT-R2 cut down to 9'-6" (114 in.).
  const cut = to((doubleTeeOfWidth(precastSectionById("12DT30+3")!, 114 * 25.4) as PrecastSection).area, "m2");
  // S-603's two 40 ft tees, less the 20 in. x 10 in. blockout each takes out of its 4 in. flange round PC-6
  // at their joint (800 in.³ apiece), and A-202's 16 ft tee with its ends on whole millimetres (4,877 mm).
  const blockouts = 2 * 20 * 10 * 4 * Math.pow(0.0254, 3);
  // Include the 30 ft IT42/24 passing through the S-601 beam pocket.
  const resection = a("IT42/24") * 24 * FT * 1e-3;
  const hand = bay + resection + (a("12DT30+3") + cut + 2 * a("SP60/8")) * Math.round(59.5 * FT) * 1e-3 + 2 * a("12DT34") * 40 * FT * 1e-3 - blockouts + a("12DT34") * Math.round(16 * FT) * 1e-3 + a("IT42/24") * 30 * FT * 1e-3;
  const measured = ids.reduce((s, id) => s + measureElement(model.elements, model.elements[id]!)!.values["qto.volume"]!, 0);
  expect(measured).toBeCloseTo(hand, 9);
  const vol = rows.values.get("qto.volume");
  if (vol?.type !== "quantity") throw new Error("CONCRETE should be a quantity column");
  expect(Array.from(vol.values).reduce((s, v) => s + v, 0)).toBeCloseTo(hand, 9);
  // The printed sheet carries the project total. The bay alone accounts for 89.67 yd³.
  const page = sceneToSvg(buildSheetSceneFor(model, BEAM_CONCRETE_SHEET, { projectName: "Showcase" }));
  for (const text of ["BEAM CONCRETE TAKEOFF", "TB-1", "TB-2", "RB24/16", "12DT30", "CONCRETE"]) expect(page).toContain(text);
  expect(bay / M3_PER_YD3).toBeCloseTo(89.67, 2);
  expect(page).toContain("GRAND TOTAL");
  expect(page).toContain(`${(hand / FT3).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ft³`);
  expect(page).not.toContain("W16×26");
});

it("keeps S-503's labels clear and the tie beams in the load path, bearing on the bay's columns", () => {
  expect(sheetProof(model, BEAM_CONCRETE_SHEET, { labelsOnly: true }).findings.filter((f) => f.kind === "collision")).toEqual([]);
  const lp = structuralLoadPath(model);
  expect(lp.unsupportedBeamEnds.filter((u) => TIE_BEAM_IDS.includes(u.beamId))).toEqual([]);
  expect([...lp.problems].sort()).toEqual(SHOWCASE_LOAD_PATH_WARNINGS);
});
