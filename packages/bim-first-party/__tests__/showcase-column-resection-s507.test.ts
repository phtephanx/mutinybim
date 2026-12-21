/**
 * @jest-environment node
 *
 * Showcase S-507: a precast column and an inverted tee re-sectioned in place
 * (`struct.section` through `set_element_values`, what `building.setSection`
 * sends). RS-C2 goes from PC24X24 to PC24X36 and RS-IT1 from IT32/20 to
 * IT42/24; each keeps its id and mark and is redrawn from the catalogue, so
 * the plan, the section and the schedule agree with the section it names.
 * Before, the value changed and both stayed drawn at their old sizes.
 */
import { buildSheetSceneFor, evaluateScheduleV2, fieldProviderRegistry, measureElement, sceneToSvg, sheetProof, tagLines, type TagSpec, type Beam, type Column } from "@permitzip/bim-kernel";
import { buildRowSet } from "@permitzip/bim-kernel/schedules";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { COLUMN_RESECTION_IDS, COLUMN_RESECTION_SCHEDULE, COLUMN_RESECTION_SHEET } from "../src/seed/showcase-column-resection";

const IN = 25.4;
const r1 = (mm: number) => Math.round(mm * 10) / 10;
const model = createShowcaseDemoModel("showcase-s507");

describe("Showcase S-507: precast members re-sectioned in place", () => {
  it("redraws RS-C2 and RS-IT1 from their new sections and leaves RS-C1 as drawn", () => {
    const c1 = model.elements[COLUMN_RESECTION_IDS["RS-C1"]] as Column;
    const c2 = model.elements[COLUMN_RESECTION_IDS["RS-C2"]] as Column;
    const it = model.elements[COLUMN_RESECTION_IDS["RS-IT1"]] as Beam;
    expect([c1.values?.["struct.section"], r1(c1.size.x), r1(c1.size.y)]).toEqual(["PC24X24", r1(24 * IN), r1(24 * IN)]);
    expect([c2.values?.["struct.section"], c2.values?.["mark"], c2.size]).toEqual(["PC24X36", "RS-C2", { x: r1(24 * IN), y: r1(36 * IN) }]);
    expect([it.values?.["struct.section"], it.sectionName, it.widthMm, it.depthMm]).toEqual(["IT42/24", "IT42/24", r1(36 * IN), r1(42 * IN)]);
  });

  it("schedules the three members, and measures RS-C2's concrete from its new section", () => {
    const rows = withModelStatePacks(model, () => buildRowSet(model, COLUMN_RESECTION_SCHEDULE, { viewId: "s507", revision: model.revision, registry: fieldProviderRegistry() }));
    const result = evaluateScheduleV2(rows, COLUMN_RESECTION_SCHEDULE);
    const beam = rows.elementIds.indexOf(COLUMN_RESECTION_IDS["RS-IT1"]);
    const width = rows.values.get("width");
    if (width?.type !== "quantity") throw new Error("Missing width column");
    expect(width.values[beam]).toBeCloseTo(36 * IN / 1000, 6);
    expect(result.elementIds.flat().sort()).toEqual(Object.values(COLUMN_RESECTION_IDS).sort());
    // A 24 x 36 column holds 1.5 times the concrete of a 24 x 24 one over the same height.
    const volume = (id: string) => withModelStatePacks(model, () => measureElement(model.elements, model.elements[id]!)?.values["qto.volume"]) as number;
    expect(volume(COLUMN_RESECTION_IDS["RS-C2"]) / volume(COLUMN_RESECTION_IDS["RS-C1"])).toBeCloseTo(1.5, 6);
  });

  it("prints the plan, the section, the schedule and the note on S-507", () => {
    const svg = sceneToSvg(buildSheetSceneFor(model, COLUMN_RESECTION_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(svg).toContain("PRECAST MEMBERS RE-SECTIONED IN PLACE");
    expect(svg).toContain("RE-SECTIONED PRECAST MEMBERS");
    expect(svg).toContain("PC24X36");
    expect(svg).toContain("BUILDING.SETSECTION");
    const proof = sheetProof(model, COLUMN_RESECTION_SHEET, { projectName: "Showcase" });
    expect(proof.counts).toMatchObject({ unit_leak: 0 });
  });
});

describe("Showcase S-507: structural tag styles", () => {
  it("tags the re-sectioned tee with its section and the column with its mark and section, and prints no camber nobody set", () => {
    const tag = (id: string): TagSpec => {
      const item = model.elements[id];
      if (item?.kind !== "drawing_item" || !item.tag) throw new Error(`${id} is not a tag`);
      return item.tag;
    };
    expect(withModelStatePacks(model, () => tagLines(model, tag("tag-s507-it1")))).toEqual(["IT42/24"]);
    expect(withModelStatePacks(model, () => tagLines(model, tag("tag-s507-c2")))).toEqual(["RS-C2", "PC24X36"]);
  });
});
