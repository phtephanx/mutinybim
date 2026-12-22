// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * M-313: four rooftop unit types against the energy code of record, and one
 * again under a made-up city's saved amendments. The types are in the
 * model for a script to check; none is placed, so the campus's loads are not
 * changed.
 */
import { buildSheetSceneFor, elementsOfKind, sceneToSvg, sheetProof } from "@permitzip/bim-kernel";
import { energyCodeStatus } from "@permitzip/bim-pack-mechanical";
import { readEnergyCodeUnitData } from "@permitzip/bim-pack-thermal";
import { createShowcaseDemoModel } from "../src/seed";
import { ENERGY_CODE_SHEET, ENERGY_CODE_TYPES, localChangesTable, showcaseEnergyCode } from "../src/seed/showcase-energy-code";

describe("Showcase M-313 HVAC energy code check", () => {
  const model = createShowcaseDemoModel("showcase-energy-code");
  const detail = showcaseEnergyCode(model);
  const sheet = sceneToSvg(buildSheetSceneFor(model, ENERGY_CODE_SHEET, { projectName: "Showcase" })).replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/[\u00a0\s]+/g, " ");

  it("keeps the study in its own mechanical sheet slot", () => {
    const study = model.elements[ENERGY_CODE_SHEET];
    if (study?.kind !== "sheet") throw new Error("Missing energy study");
    expect(study.number).toBe("M-313");
    const sameSlot = elementsOfKind(model.elements, "sheet").filter(s =>
      s.number === study.number || (s.props?.discipline === "mechanical" && s.props.sortOrder === study.props?.sortOrder));
    expect(sameSlot.map(s => s.id)).toEqual([ENERGY_CODE_SHEET]);
  });

  it("saves the types with values the check reads, and places none", () => {
    for (const id of ENERGY_CODE_TYPES) {
      const type = model.elements[id];
      if (type?.kind !== "part_type") throw new Error(`the M-313 part type ${id} is missing`);
      expect(readEnergyCodeUnitData({ def: type.definition }).issues).toEqual([]);
    }
    expect(elementsOfKind(model.elements, "part").filter((p) => ENERGY_CODE_TYPES.includes(p.typeId))).toEqual([]);
  });

  it("shows the options one size up brings in", () => {
    const of = (i: number) => Object.fromEntries((detail.units[i]?.checks ?? []).map((c) => [c.id, energyCodeStatus(c)]));
    const [four, five, seven, nominal] = [of(0), of(1), of(2), of(3)];
    expect(four).toMatchObject({ economizer: "not_required", economizer_relief: "not_required", demand_control_ventilation: "not_required" });
    expect(five).toMatchObject({ economizer: "missing", economizer_relief: "not_confirmed", demand_control_ventilation: "not_confirmed" });
    // Every option stated: only the furnace is left to compare by hand.
    expect(Object.entries(seven).filter(([, s]) => s !== "stated" && s !== "not_required")).toEqual([["minimum_heating_efficiency", "not_confirmed"]]);
    expect(Object.values(nominal).filter((s) => s === "stated" || s === "not_required")).toEqual([]);
  });

  it("prints the results, the open items and the COMcheck values", () => {
    for (const text of ["HVAC ENERGY CODE CHECK, IECC 2021 C403", "REQUIRED: NOT PROVIDED", "HVAC ENERGY CODE OPEN ITEMS", "HVAC VALUES TO TYPE INTO COMCHECK", "NOT STATED", "MutinyBIM does not send them", "licensed professional", "climate zone 4A"]) expect(sheet.toLowerCase()).toContain(text.toLowerCase());
  });

  it("follows the recorded code, and shows what a saved local code changes", () => {
    expect(detail.code).toMatchObject({ id: "iecc_2021", chosen: "code_of_record", notes: [expect.stringContaining("Virginia")] });
    const rows = localChangesTable(model).rows;
    expect(rows).toContainEqual({ provision: "Air economizer", record: "Not required", local: "Required", why: expect.stringContaining("Lower economizer limit") });
    expect(rows).toContainEqual({ provision: "Refrigerant leak alarm", record: "Not in this code", local: "Required", why: expect.stringContaining("EC-2") });
    for (const text of ["Same 4 ton unit, amended code", "Example City", "no amendments"]) expect(sheet.toLowerCase()).toContain(text.toLowerCase());
  });

  it("fits the sheet", () => {
    expect(sheetProof(model, ENERGY_CODE_SHEET, { projectName: "Showcase" }).findings).toEqual([]);
  });
});
