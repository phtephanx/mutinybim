// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * M-312: the M-308 rooftop unit's airside schematic, its air states the same as M-308 prints.
 */
import { buildSheetSceneFor, executeCommand, sceneToSvg, sheetProof, type ModelState } from "@permitzip/bim-kernel";
import { compileModelToEpJson } from "@permitzip/bim-pack-thermal";
import { createShowcaseDemoModel } from "../src/seed";
import { UNIT_SCHEMATIC_SHEET, UNIT_SCHEMATIC_UNIT } from "../src/seed/showcase-unit-schematic";
import { unitSelectionStudy } from "../src/seed/showcase-unit-selection";

describe("Showcase M-312 airside unit schematic", () => {
  const model = createShowcaseDemoModel("showcase-unit-schematic");
  const textOf = (m: ModelState): string => sceneToSvg(buildSheetSceneFor(m, UNIT_SCHEMATIC_SHEET, { projectName: "Showcase" })).replace(/<[^>]+>/g, " ").replace(/[\u00a0\s]+/g, " ");

  it("draws the unit's components, airflows and M-308's states, and fits the sheet", () => {
    const text = textOf(model);
    for (const words of ["OA 250 CFM", "RA 1,750 CFM", "SA 2,000 CFM", "ECON", "HGR", "EH", "RLF", "Selection: PASS", "Needs licensed review"]) expect(text).toContain(words);
    // The unit is at the site's elevation and M-308 at sea level, so they agree to 0.1 °F.
    for (const s of unitSelectionStudy().at.get(55)!.states) {
      const [, db, wb] = new RegExp(`${s.label} ${s.airflowCfm.toLocaleString("en-US")} ([\\d.]+) ([\\d.]+) `).exec(text) ?? [];
      expect([s.label, Math.abs(Number(db) - s.dryBulbF) < 0.16, Math.abs(Number(wb) - s.wetBulbF) < 0.16]).toEqual([s.label, true, true]);
    }
    expect(sheetProof(model, UNIT_SCHEMATIC_SHEET, { projectName: "Showcase" }).findings).toEqual([]);
  });

  it("follows a design value changed on the unit", () => {
    const res = executeCommand(model, { type: "set_parameters", id: UNIT_SCHEMATIC_UNIT, scope: "instance", values: { design_outdoor_air_cfm: 500 } });
    if (!res.ok) throw new Error(res.error.message);
    const text = textOf(res.model);
    expect(text).toContain("OA 500 CFM");
    expect(text).toContain("RA 1,500 CFM");
  });

  it("adds nothing to the building's energy model", () => {
    const { [UNIT_SCHEMATIC_UNIT]: _, ...rest } = model.elements;
    const file = (m: ModelState): string => JSON.stringify(compileModelToEpJson(m, { hvacMode: "auto" }).epJson);
    expect(file(model)).toBe(file({ ...model, elements: rest } as ModelState));
  });
});
