/**
 * @jest-environment node
 *
 * Showcase S-522: beams stretched and shortened from one end, the edit a drag
 * of the plan's beam end grip sends (`set_element_placement` with the beam's
 * own line and one end changed). EN-J1 is stretched to the girder and EN-J2
 * shortened back to it; the other ends, sections and marks stay, and the
 * schedule reads the new lengths.
 */
import { buildSheetSceneFor, evaluateScheduleV2, fieldProviderRegistry, sceneToSvg, sheetProof, type Beam } from "@permitzip/bim-kernel";
import { buildRowSet } from "@permitzip/bim-kernel/schedules";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { BEAM_END_STRETCH_IDS, BEAM_END_STRETCH_SCHEDULE, BEAM_END_STRETCH_SHEET } from "../src/seed/showcase-beam-end-stretch";

const FT = 304.8;
const model = createShowcaseDemoModel("showcase-s522");
const beam = (id: string): Beam => {
  const el = model.elements[id];
  if (el?.kind !== "beam") throw new Error(`${id} is not a beam`);
  return el;
};
const feet = (v: number, origin: number) => Math.round(((v - origin) / FT) * 1000) / 1000;

describe("Showcase S-522: beam ends stretched and shortened", () => {
  it("meets the girder at x = 20 ft and keeps the start, section and mark of each joist", () => {
    const g = beam(BEAM_END_STRETCH_IDS.girder);
    const short = beam(BEAM_END_STRETCH_IDS.short);
    const long = beam(BEAM_END_STRETCH_IDS.long);
    expect(short.end.x).toBe(g.start.x);
    expect(long.end.x).toBe(g.start.x);
    expect(feet(short.end.x - short.start.x, 0)).toBe(20);
    expect(feet(long.end.x - long.start.x, 0)).toBe(20);
    expect([short.values?.["mark"], long.values?.["mark"]]).toEqual(["EN-J1", "EN-J2"]);
    expect([short.widthMm, short.depthMm]).toEqual([152, 305]);
    // The placement and the flat line agree after the edit.
    expect(short.placement).toMatchObject({ kind: "line", start: short.start, end: short.end });
  });

  it("schedules the three beams with their new lengths", () => {
    const rows = withModelStatePacks(model, () => buildRowSet(model, BEAM_END_STRETCH_SCHEDULE, { viewId: "s522", revision: model.revision, registry: fieldProviderRegistry() }));
    const result = evaluateScheduleV2(rows, BEAM_END_STRETCH_SCHEDULE);
    expect(result.elementIds.flat().sort()).toEqual(Object.values(BEAM_END_STRETCH_IDS).sort());
  });

  it("keeps the edited members on S-522 when marks change and rejects matching marks from other groups", () => {
    const joist = beam(BEAM_END_STRETCH_IDS.short);
    const outsider = beam("s509-g1");
    const renamed = { ...model, elements: {
      ...model.elements,
      [joist.id]: { ...joist, values: { ...joist.values, mark: "J-101" } },
      [outsider.id]: { ...outsider, values: { ...outsider.values, mark: "EN-OTHER" } },
    } };
    const rows = withModelStatePacks(renamed, () => buildRowSet(renamed, BEAM_END_STRETCH_SCHEDULE, { viewId: "s522", revision: renamed.revision, registry: fieldProviderRegistry() }));
    const result = evaluateScheduleV2(rows, BEAM_END_STRETCH_SCHEDULE);
    expect(result.elementIds.flat().sort()).toEqual(Object.values(BEAM_END_STRETCH_IDS).sort());
  });

  it("prints the plan, the schedule and the note on S-522", () => {
    const svg = sceneToSvg(buildSheetSceneFor(model, BEAM_END_STRETCH_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(svg).toContain("BEAM ENDS STRETCHED AND SHORTENED");
    expect(svg).toContain("BEAM LENGTHS AFTER END EDITS");
    expect(svg).toContain("BUILDING.MOVEBEAMEND");
    // Each live mark appears on the plan and in the schedule, apart from the explanatory note.
    for (const mark of ["EN-J1", "EN-J2", "EN-G1"]) expect(svg.split(`>${mark}<`).length - 1).toBe(2);
    expect(sheetProof(model, BEAM_END_STRETCH_SHEET, { projectName: "Showcase" }).counts).toMatchObject({ unit_leak: 0 });
  });
});
