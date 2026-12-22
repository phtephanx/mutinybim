/**
 * @jest-environment node
 *
 * Showcase S-533: steel columns and a beam whose wide-flange sections the
 * catalogue lacks, given with their own dimensions (`struct.section_definition`,
 * what `building.column`, `building.beam` and `building.setSection` send). The
 * plan, the tags, the schedule and the steel weight read the one record.
 */
import { buildSheetSceneFor, evaluateScheduleV2, fieldProviderRegistry, measureElement, sceneToSvg, sheetProof, tagLines, type TagSpec, type Beam, type Column } from "@permitzip/bim-kernel";
import { buildRowSet } from "@permitzip/bim-kernel/schedules";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { structuralLoadPath } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { OWN_SECTION_IDS, OWN_SECTION_SCHEDULE, OWN_SECTION_SHEET } from "../src/seed/showcase-own-sections";

const model = createShowcaseDemoModel("showcase-s533");
const [c1, c2, b1] = [OWN_SECTION_IDS["OS-C1"], OWN_SECTION_IDS["OS-C2"], OWN_SECTION_IDS["OS-B1"]];
const LB = 0.45359237;

describe("Showcase S-533: steel sections given with their own dimensions", () => {
  it("sizes and weighs each member from its own section, the re-sectioned column included", () => {
    expect([c1, c2].map((id) => (model.elements[id] as Column).size)).toEqual([{ x: 254, y: 330.2 }, { x: 254, y: 330.2 }]);
    const beam = model.elements[b1] as Beam;
    expect([beam.sectionName, beam.widthMm, beam.depthMm]).toEqual(["DW15X39", 177.8, 381]);
    const values = (id: string) => withModelStatePacks(model, () => measureElement(model.elements, model.elements[id]!)!.values);
    expect(values(b1)["qto.mass"]! / LB).toBeCloseTo(20 * 39, 4);
    expect(values(c2)["qto.mass"]).toBeCloseTo(values(c1)["qto.mass"]!, 6);
  });

  it("schedules the three members under their own section names", () => {
    const rows = withModelStatePacks(model, () => buildRowSet(model, OWN_SECTION_SCHEDULE, { viewId: "s533", revision: model.revision, registry: fieldProviderRegistry() }));
    expect(evaluateScheduleV2(rows, OWN_SECTION_SCHEDULE).elementIds.flat().sort()).toEqual([b1, c1, c2].sort());
  });

  it("prints the plan, the section, the schedule and the note on S-533", () => {
    const svg = sceneToSvg(buildSheetSceneFor(model, OWN_SECTION_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    for (const words of ["STEEL WITH ITS OWN SECTIONS", "MEMBERS WITH THEIR OWN SECTIONS", "DW13×58", "DW15×39", "BUILDING.SETSECTION", "UNVERIFIED EXAMPLE"]) expect(svg).toContain(words);
    expect(sheetProof(model, OWN_SECTION_SHEET, { projectName: "Showcase" }).counts).toMatchObject({ unit_leak: 0 });
    const tag = (id: string): TagSpec => {
      const item = model.elements[id];
      if (item?.kind !== "drawing_item" || !item.tag) throw new Error(`${id} is not a tag`);
      return item.tag;
    };
    expect(withModelStatePacks(model, () => [tagLines(model, tag("tag-s533-b1")), tagLines(model, tag("tag-s533-c2"))])).toEqual([["DW15X39"], ["OS-C2", "DW13X58"]]);
  });

  it("leaves out the beam's deflection once it has an E, and names the Ix nobody gave", () => {
    const beam = model.elements[b1] as Beam;
    const lp = withModelStatePacks(model, () => structuralLoadPath({ ...model, elements: { ...model.elements, [b1]: { ...beam, values: { ...beam.values, "struct.elastic_modulus": 29_000 } } } }));
    expect(lp.beams.find((b) => b.id === b1)?.maxDeflection).toBeUndefined();
    expect(lp.problems).toEqual(expect.arrayContaining([expect.stringContaining('OS-B1: deflection omitted: section "DW15X39" was given without its moment of inertia')]));
  });
});
