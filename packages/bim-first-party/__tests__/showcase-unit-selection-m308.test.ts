// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * M-308: a rooftop unit type with published capacity tables, checked against
 * one load at three humidity setpoints. The type is in the model for a script
 * to check. The one placed unit is on M-312, on no duct system.
 */
import { buildSheetSceneFor, elementsOfKind, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { readCoolingCapacityTables } from "@permitzip/bim-pack-thermal";
import { createShowcaseDemoModel } from "../src/seed";
import { UNIT_SELECTION_SHEET, UNIT_SELECTION_TYPE, unitSelectionStudy } from "../src/seed/showcase-unit-selection";
import { UNIT_SCHEMATIC_UNIT } from "../src/seed/showcase-unit-schematic";

describe("Showcase M-308 unit selection from published capacity", () => {
  const model = createShowcaseDemoModel("showcase-unit-selection");
  const sheet = sceneToSvg(buildSheetSceneFor(model, UNIT_SELECTION_SHEET, { projectName: "Showcase" })).replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/[\u00a0\s]+/g, " ");
  const { at } = unitSelectionStudy();

  it("keeps the type's tables, and places only M-312's unit, on no duct", () => {
    const type = model.elements[UNIT_SELECTION_TYPE];
    if (type?.kind !== "part_type") throw new Error("the M-308 part type is missing");
    const { tables, issues } = readCoolingCapacityTables({ def: type.definition });
    expect(issues).toEqual([]);
    expect(tables?.stages.map((s) => Object.keys(s.modes))).toEqual([["subcooling", "hot_gas_reheat"], ["subcooling", "hot_gas_reheat"]]);
    expect(elementsOfKind(model.elements, "part").filter((p) => p.typeId === UNIT_SELECTION_TYPE).map((p) => [p.id, p.links])).toEqual([[UNIT_SCHEMATIC_UNIT, undefined]]);
  });

  it("runs more reheat as the humidity setpoint drops, until the hour is too short", () => {
    const run = (pct: number, mode: string) => at.get(pct)?.dehumidification?.modes.find((m) => m.mode === mode)?.runShare ?? Number.NaN;
    expect([60, 55, 50].map((p) => run(p, "hot_gas_reheat") > 0)).toEqual([false, true, true]);
    expect(run(50, "hot_gas_reheat")).toBeGreaterThan(run(55, "hot_gas_reheat"));
    expect([60, 55, 50].map((p) => at.get(p)?.dehumidification?.holdsBoth)).toEqual([true, true, false]);
    expect(at.get(50)?.dehumidification?.roomDrift?.driftF).toBeGreaterThan(0);
    expect(at.get(50)?.verdict).toBe("fail");
    expect(at.get(55)?.verdict).toBe("pass");
    expect(at.get(55)?.checks.every((c) => c.marginBtuh !== null && c.marginBtuh >= 0)).toBe(true);
  });

  it("prints the states, the checks and each setpoint's result", () => {
    for (const text of ["COIL ENTERING", "Reference only: 60,000 Btu/h", "61,829 Btu/h", "Latent at 55% RH", "Design moisture shortfall", "SUBCOOLING RUNS", "HOT GAS REHEAT RUNS", "SYNTHETIC TABLE SYN-RTU-5R", "NEEDS LICENSED REVIEW", "mechanical.selectUnit"]) expect(sheet.toLowerCase()).toContain(text.toLowerCase());
  });

  it("fits the sheet", () => {
    expect(sheetProof(model, UNIT_SELECTION_SHEET, { projectName: "Showcase" }).findings).toEqual([]);
  });
});
