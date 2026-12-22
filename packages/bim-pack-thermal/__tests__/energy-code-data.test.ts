// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * What an energy-code check reads from a unit, and what it leaves unstated.
 */
import { buildCoolingCapacityTables, coolingStageAirflowParam, COOLING_TABLE_SOURCE_PARAM, readEnergyCodeUnitData } from "../src";
import { partTypeWith, syntheticSpec } from "./synthetic-unit-table";

describe("reading a unit's data", () => {
  const plain = { ...partTypeWith({}, []), familyName: "Unit", typeName: "Gas heat unit", connectors: [], instanceParams: [], typeParams: [], typeValues: {} } as never;
  const read = (values: Record<string, number | string | boolean>, given?: Record<string, number | string | boolean>) => readEnergyCodeUnitData({ def: plain, values, ...(given ? { given } : {}) });

  it("never takes nominal tons as the rated capacity", () => {
    const { cooling } = read({ cooling_tons: 5 });
    expect(cooling).toEqual({ kind: "unknown", reason: expect.stringContaining("5 nominal tons") });
    expect(read({}).cooling).toEqual({ kind: "unknown", reason: expect.stringContaining("no rated cooling capacity") });
  });

  it("keeps an exact capacity exact in each stored unit", () => {
    expect([read({ cooling_capacity_btuh: 54_000 }), read({ cooling_mbh: 54 })].map((d) => d.cooling)).toEqual([expect.objectContaining({ btuh: 54_000 }), expect.objectContaining({ btuh: 54_000 })]);
    expect(read({ cooling_capacity_btuh: 54_000 }, { cooling_capacity_btuh: 53_900 }).cooling).toEqual({ kind: "rated", btuh: 53_900, from: "cooling_capacity_btuh, given for this check" });
  });

  it("doesn't take the heating type from the type's name, and reports what it can't read", () => {
    const d = read({ economizer: "yes", ieer: -1, energy_code_exceptions: "economizer:heat_recovery other" });
    expect(d.heatingType).toBeUndefined();
    expect([d.economizer, d.ieer]).toEqual([undefined, undefined]);
    expect(d.exceptions).toEqual(["economizer:heat_recovery"]);
    expect(d.issues).toHaveLength(3);
  });

  it("takes a high limit on the outdoor air damper over the unit's own, as the energy model does", () => {
    const at = (params: Record<string, string | number>, typeValues: Record<string, number> = {}, given?: Record<string, number>) => {
      const sections = [{ id: "in", name: "1", role: "intake" }, { id: "oa", name: "2", role: "damper", params }, { id: "mix", name: "3", role: "mixing_box" }];
      const section = (sectionId: string) => ({ kind: "section" as const, sectionId });
      const sectionLinks = [{ id: "a", from: section("in"), to: section("oa") }, { id: "b", from: section("oa"), to: section("mix") }];
      const d = readEnergyCodeUnitData({ def: { ...(plain as object), sections, sectionLinks, typeValues } as never, sections, ...(given ? { given } : {}) });
      return [d.highLimitF?.value, d.issues.length];
    };
    expect(at({}, { economizer_high_limit_f: 65 })).toEqual([65, 0]);
    expect(at({ economizer_high_limit_f: 75 }, { economizer_high_limit_f: 65 })).toEqual([75, 0]);
    expect(at({ economizer_high_limit_f: 75 }, {}, { economizer_high_limit_f: 65 })).toEqual([65, 0]);
    // A setting that can't be read is not replaced by the unit's own.
    expect(at({ economizer_high_limit_f: "high" }, { economizer_high_limit_f: 65 })).toEqual([undefined, 1]);
  });

  it("reads an economizer from a yes or no, or from the outdoor air section the energy model reads", () => {
    const withSections = (params: Record<string, string | boolean>, typeValues: Record<string, string | boolean> = {}, given?: Record<string, string>) => {
      const section = (sectionId: string) => ({ kind: "section" as const, sectionId });
      const sections = [{ id: "in", name: "1", role: "intake" }, { id: "oa", name: "2", role: "damper", params }, { id: "mix", name: "3", role: "mixing_box" }];
      const sectionLinks = [{ id: "a", from: section("in"), to: section("oa") }, { id: "b", from: section("oa"), to: section("mix") }];
      const d = readEnergyCodeUnitData({ def: { ...(plain as object), sections, sectionLinks, typeValues } as never, sections, ...(given ? { given } : {}) });
      return [d.economizer?.value, d.issues.length];
    };
    expect([true, false].map((economizer) => read({ economizer })).map((d) => [d.economizer?.value, d.issues.length])).toEqual([["air", 0], ["none", 0]]);
    expect(withSections({ control: "modulating", economizer: true })).toEqual(["air", 0]);
    expect(withSections({ control: "modulating", economizer: false })).toEqual(["none", 0]);
    expect(withSections({ control: "fixed" })).toEqual(["none", 0]);
    // A modulating damper alone can be for demand control ventilation.
    expect(withSections({ control: "modulating" })).toEqual([undefined, 0]);
    expect(withSections({ control: "fixed" }, { economizer: "water" })).toEqual(["water", 0]);
    // The type and its sections disagree: not stated, with the reason, until someone settles it.
    expect(withSections({ control: "modulating", economizer: true }, { economizer: "unsure" })).toEqual([undefined, 1]);
    expect(withSections({ control: "fixed" }, { economizer: "air" })).toEqual([undefined, 1]);
    expect(withSections({ control: "modulating", economizer: true }, { economizer: "none" })).toEqual([undefined, 1]);
    expect(withSections({ control: "fixed" }, {}, { economizer: "air" })).toEqual(["air", 0]);
  });

  it("reads the capacity tables mech.unit_selection uses: net as rated, gross only as an upper bound", () => {
    const from = (spec: ReturnType<typeof syntheticSpec>) => {
      const built = buildCoolingCapacityTables(spec);
      expect(built.issues).toEqual([]);
      return readEnergyCodeUnitData({ def: { ...(plain as object), curves: built.curves, typeValues: { [COOLING_TABLE_SOURCE_PARAM]: "Synthetic", ...Object.fromEntries(built.stageAirflowCfm.map((c, i) => [coolingStageAirflowParam(i + 1), c])) } } as never }).cooling;
    };
    // The synthetic top stage is 60,000 Btu/h at 80/67 °F entering and 95 °F outdoor.
    expect(from(syntheticSpec())).toMatchObject({ kind: "gross_only", grossBtuh: 60_000 });
    const net = syntheticSpec();
    expect(from({ ...net, basis: "net", stages: net.stages.map((s) => ({ ...s, indoorFanW: 700 })) })).toMatchObject({ kind: "rated", btuh: 60_000 });
  });
});
