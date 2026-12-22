// SPDX-License-Identifier: Apache-2.0
/** @jest-environment node */
import { SCHEMATIC_ROLE_GLYPH_POINT, type PartTypeDefinition } from "@permitzip/bim-kernel";
import { contribute, definePack, MECHANICAL_MANIFEST, PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { unitAirPath, unitStatePoints, type UnitAirPathSpec } from "@permitzip/bim-pack-thermal";
import { unitAirBalance, type UnitDescription } from "../src";
import { Drawing } from "../src/automation/drawing-paper";
import { drawAirflowWords, drawUnitPicture } from "../src/automation/drawing-unit";
import { MECHANICAL_SCHEMATIC_GLYPHS } from "../src/diagrams/schematic-glyphs";

const PACKS = PackSet.create([definePack(MECHANICAL_MANIFEST, [contribute(SCHEMATIC_ROLE_GLYPH_POINT, MECHANICAL_SCHEMATIC_GLYPHS)])]);

const electricUnit: UnitAirPathSpec = { fan: "draw_through", economizer: true, damperActuators: "linked", relief: "barometric", reheat: "hot_gas", heat: "electric", smokeDetectors: ["supply", "return"] };

type Air = { supply?: number | null; outdoor?: number | null; relief?: number | null };
const airflow = ({ supply = 2000, outdoor = 400, relief = null }: Air): UnitDescription["airflow"] => ({ supply: { cfm: supply }, outdoor: { cfm: outdoor }, return: { cfm: null }, relief: { cfm: relief } });

function draw(spec: UnitAirPathSpec | null, returnCfm: number | null, air: Air = {}, returnPath: UnitDescription["returnPath"] = "ducted", outlets = 2000) {
  const def: PartTypeDefinition = { ...BASE, ...(spec ? unitAirPath(spec) : {}) };
  const unit: UnitDescription = {
    unitId: "u" as UnitDescription["unitId"], sections: def.sections ?? [], cooling: null, coolingStages: null, heat: null, reheat: null, fan: null, economizer: spec?.economizer ?? null, economizerLimit: {},
    relief: spec?.relief ?? null, airflow: airflow(air), returnPath,
  };
  const p = new Drawing("n");
  const picture = withPackSet(PACKS, () => drawUnitPicture(p, { def, unit, values: {}, returnCfm, outlets: { cfm: outlets, count: 9 } }));
  if (picture) drawAirflowWords(p, picture.words, []);
  const words = p.items.flatMap((i) => (i.shape === "text" ? [i.lines.map((l) => l.text).join("")] : []));
  return { def, picture, words, text: words.join(" | "), items: p.items };
}
const BASE: PartTypeDefinition = {
  id: "test:rtu", name: "Synthetic unit", version: 1, category: "mechanical_equipment", ifcClass: "IfcUnitaryEquipment",
  dimensions: { widthMm: 1000, depthMm: 1000, heightMm: 1000 }, connectors: [], params: [], typeValues: {},
} as unknown as PartTypeDefinition;

describe("a unit's picture on the flow sheet", () => {
  it("follows the unit's own component order", () => {
    const order = (spec: UnitAirPathSpec) => {
      const { picture } = draw(spec, 1700);
      return [...(picture?.sections.values() ?? [])].filter((s) => s.top === 185).sort((a, b) => a.x - b.x).map((s) => s.id);
    };
    expect(order(electricUnit)).toEqual(["oa_hood", "oa_damper", "mixing_box", "filter", "cooling_coil", "reheat_coil", "supply_fan", "heating_section", "supply_smoke"]);
    expect(order({ fan: "blow_through", economizer: false, heat: "gas" })).toEqual(["oa_hood", "oa_damper", "mixing_box", "filter", "supply_fan", "cooling_coil", "heating_section"]);
  });

  it("names each coil and numbers the state points in path order", () => {
    const { def, words } = draw(electricUnit, 1700);
    expect(words).toEqual(expect.arrayContaining(["DX", "HGR", "EH", "SD", "1", "2", "3", "4", "5", "6", "7"]));
    expect(words).not.toContain("GAS");
    expect(unitStatePoints(def).map((s) => `${s.number} ${s.sectionId}`)).toEqual(["1 oa_hood", "2 return_air", "3 mixing_box", "4 cooling_coil", "5 reheat_coil", "6 supply_fan", "7 heating_section"]);
    expect(draw({ fan: "draw_through", economizer: true, heat: "gas" }, 1600).words).toContain("GAS");
  });

  it("draws one motor for linked dampers, one on each for separate ones, and none it was not told about", () => {
    const motors = (spec: UnitAirPathSpec) => draw(spec, 1600).words.filter((w) => w === "M").length;
    expect(motors({ fan: "draw_through", economizer: true, damperActuators: "linked" })).toBe(1);
    expect(motors({ fan: "draw_through", economizer: true, damperActuators: "separate" })).toBe(2);
    expect(motors({ fan: "draw_through", economizer: false })).toBe(0);
    expect(motors({ fan: "draw_through", economizer: true })).toBe(0);
    expect(draw({ fan: "draw_through", economizer: true }, 1600).text).toContain("MISSING: damper actuator not stated");
    expect(draw(electricUnit, 1700).text).not.toContain("not stated");
  });

  it("takes relief from what the return leaves over at minimum outdoor air", () => {
    const { text, words } = draw(electricUnit, 1700);
    expect(text).toContain("AT MINIMUM OUTDOOR AIR");
    expect(words[words.indexOf("RELIEF") + 1]).toBe("100");
    expect(words[words.indexOf("RECIRCULATION") + 1]).toBe("1,600");
    expect(text).not.toContain("DON'T BALANCE");
    const { words: none } = draw(electricUnit, 1600);
    expect(none[none.indexOf("RELIEF") + 1]).toBe("0");
  });

  it("prints a missing return as missing, and says the recirculation is calculated", () => {
    const { words, text } = draw(electricUnit, null, {}, "unknown");
    expect(words[words.indexOf("RA") + 1]).toBe("MISSING");
    expect(words[words.indexOf("RELIEF") + 1]).toBe("MISSING");
    expect(words[words.indexOf("RECIRCULATION") + 1]).toBe("1,600 (SA - OA)");
    expect(text).toContain("Balance not checked: no return airflow.");
    expect(text).toContain("Return path not in the model.");
  });

  it("prints airflows that don't balance as they are, with the gap", () => {
    // The unit states 200 CFM of relief, so 1,600 CFM of return leaves only 1,400.
    const { words, text } = draw(electricUnit, 1600, { relief: 200 });
    expect(words[words.indexOf("RA") + 1]).toBe("1,600");
    expect(words[words.indexOf("RECIRCULATION") + 1]).toBe("1,400");
    expect(text).toContain("AIRFLOWS DON'T BALANCE: Return leaves 1,400 CFM to recirculate, but supply less outdoor air is 1,600. Gap 200.");
    expect(draw(electricUnit, 1700, {}, "ducted", 1900).text).toContain("The supply outlets take 100 CFM less than the unit supplies.");
  });

  it("draws no relief on a unit without one, and flags return it has nowhere to send", () => {
    const spec: UnitAirPathSpec = { fan: "draw_through", economizer: true, heat: "gas" };
    expect(draw(spec, 1600).words).not.toContain("RELIEF");
    expect(draw(spec, 1600).text).toContain("No relief on this unit.");
    expect(draw(spec, 1700).text).toMatch(/DON'T BALANCE.*Gap 100\./);
  });

  it("names the ceiling plenum a return is open to, clear of the opening", () => {
    const { items, words } = draw(electricUnit, 1700, {}, "plenum");
    expect(words).toContain("CEILING PLENUM");
    const outline = items.find((i) => i.shape === "polyline" && i.weight === "heavy" && i.closed);
    const plenum = items.find((i) => i.shape === "polyline" && i.dashed);
    if (outline?.shape !== "polyline" || plenum?.shape !== "polyline") throw new Error("Missing outline");
    const upper = outline.points.filter((q) => q.y > 380 * 0.97).map((q) => q.x);
    expect(Math.min(...plenum.points.map((q) => q.x))).toBeGreaterThan(Math.max(...upper));
    expect(draw(electricUnit, 1700).words).not.toContain("CEILING PLENUM");
  });

  it("says so when a unit lists no sections", () => {
    const { picture, text } = draw(null, 1600);
    expect(picture).toBeNull();
    expect(text).toContain("COMPONENTS NOT LISTED");
    expect(text).toContain("parts.unitAirPath");
  });
});

it("balances a unit only from airflows it is given", () => {
  const at = (returnCfm: number | null, air: Air = {}, relief: UnitDescription["relief"] = "barometric") => unitAirBalance({ airflow: airflow(air), relief }, returnCfm);
  expect(at(1700)).toMatchObject({ reliefCfm: 100, recirculatedCfm: 1600, recirculatedFrom: "return", gapCfm: 0 });
  expect(at(1500)).toMatchObject({ reliefCfm: 0, recirculatedCfm: 1500, gapCfm: -100 });
  expect(at(1700, { outdoor: null })).toMatchObject({ reliefCfm: null, recirculatedCfm: null, gapCfm: null });
  expect(at(null, { supply: null })).toMatchObject({ recirculatedCfm: null, recirculatedFrom: null, gapCfm: null });
  expect(at(1600, {}, null)).toMatchObject({ hasRelief: false, reliefCfm: null, recirculatedCfm: 1600, gapCfm: 0 });
});
