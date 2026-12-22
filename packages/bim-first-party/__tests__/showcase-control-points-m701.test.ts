// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * M-701 shows one set of control points twice: tagged on the HVAC system
 * schematic and listed in the points schedule, with nothing typed on the sheet
 * standing in for either. Its equipment stays off the building's own
 * schematics and schedules.
 */
import { buildSheetSceneFor, evaluateDiagram, executeCommand, sceneToSvg, sheetProof, type Command, type ModelState, type ViewElement } from "@permitzip/bim-kernel";
import { controlsIndexOf } from "@permitzip/bim-pack-mechanical";
import { createShowcaseDemoModel } from "../src/seed";
import { CONTROL_POINTS_PART_IDS, CONTROL_POINTS_SHEET, CONTROL_POINTS_VIEWS } from "../src/seed/showcase-control-points";

const svgOf = (model: ModelState): string => sceneToSvg(buildSheetSceneFor(model, CONTROL_POINTS_SHEET, { projectName: "Showcase" }));
const count = (svg: string, text: string): number => svg.split(`>${text}<`).length - 1;

describe("Showcase M-701 control points", () => {
  const model = createShowcaseDemoModel("showcase-control-points");
  const index = controlsIndexOf(model.elements);

  it("every point has its device and controller, and every sensor a point", () => {
    // The Showcase's other units have points too; this sheet's equipment has these.
    const own = new Set(CONTROL_POINTS_PART_IDS);
    const points = index.points.filter((r) => own.has(r.point.hostId));
    expect(points).toHaveLength(41);
    expect(points.flatMap((r) => r.problems)).toEqual([]);
    expect(index.bareDevices.filter((d) => own.has(d.part.id))).toEqual([]);
  });

  it("prints each wired point's mark on the schematic and in the list, with no layout finding", () => {
    const svg = svgOf(model);
    for (const mark of ["EF1-C", "EF2-C", "OCC-T", "SF1-R", "SF2-R"]) expect([mark, count(svg, mark)]).toEqual([mark, 2]);
    expect(sheetProof(model, CONTROL_POINTS_SHEET, { projectName: "Showcase" }).counts).toMatchObject({ viewport_overhang: 0 });
  });

  it("follows a deleted device and a renamed point on both halves of the sheet", () => {
    const edits: Command[] = [
      { type: "set_element_values", elementIds: ["m701-ef-1-start"], values: { "mechanical.point_tag": "EF1-S" } },
      { type: "delete_elements", ids: ["m701-os-1"], policy: "disconnect" },
    ];
    const next = edits.reduce((m, command) => {
      const res = executeCommand(m, command);
      if (!res.ok) throw new Error(res.error.message);
      return { ...res.model, revision: (m.revision + 1) as ModelState["revision"] };
    }, model);
    const svg = svgOf(next);
    expect(count(svg, "EF1-S")).toBe(2);
    expect(count(svg, "EF1-C")).toBe(0);
    expect(count(svg, "MISSING DEVICE")).toBeGreaterThan(0);
    // The list keeps the row, and its interlock cell names the point; the tag went with its device.
    const tags = (m: ModelState): number => JSON.stringify(evaluateDiagram(m.elements, m.elements[CONTROL_POINTS_VIEWS.schematic] as ViewElement, "imperial")).split('"OCC-T"').length - 1;
    expect(tags(model)).toBeGreaterThan(0);
    expect(tags(next)).toBe(0);
    expect(count(svg, "OCC-T")).toBeGreaterThan(0);
  });

  it("stays off the building's other schematics", () => {
    for (const el of Object.values(model.elements)) {
      if (el.kind !== "view" || !el.props?.diagram || el.id === CONTROL_POINTS_VIEWS.schematic) continue;
      const drawn = evaluateDiagram(model.elements, el as ViewElement, "imperial");
      expect([el.name, drawn?.equipment.filter((e) => CONTROL_POINTS_PART_IDS.includes(e)) ?? []]).toEqual([el.name, []]);
    }
  });
});
