/** @jest-environment node */
// SPDX-License-Identifier: Apache-2.0
import type { ItemData } from "@thatopen/fragments";
import { readStated, statesSiThermalUnit, type ReadItems } from "../src/ifc-stated";

/** A tiny item store that answers like Fragments' getItemsData and records which ids each ask opened with which relations. */
function store(items: Record<number, ItemData>) {
  const asked: { ids: number[]; relations: string[] }[] = [];
  const read: ReadItems = (ids, config) => {
    asked.push({ ids: [...ids], relations: Object.keys(config.relations ?? {}) });
    return ids.map((id) => {
      const item = items[id] ?? {};
      const wanted = new Set(Object.keys(config.relations ?? {}));
      return Object.fromEntries(Object.entries(item).filter(([key, value]) => !Array.isArray(value) || wanted.has(key))) as ItemData;
    });
  };
  return { read, asked };
}

const row = (id: number, category: string, name?: string, more: ItemData = {}): ItemData => ({
  _localId: { value: id }, _category: { value: category }, _guid: { value: `guid-${id}` },
  ...(name === undefined ? {} : { Name: { value: name, type: "IFCLABEL" } }), ...more,
});
const value = (id: number, name: string, nominal: unknown, type: string): ItemData => row(id, "IFCPROPERTYSINGLEVALUE", name, { NominalValue: { value: nominal as never, type } });
const U = "IFCTHERMALTRANSMITTANCEMEASURE";
const siUnits = (): ItemData => row(900, "IFCUNITASSIGNMENT", undefined, { Units: [
  row(901, "IFCSIUNIT", "METRE", { UnitType: { value: "LENGTHUNIT" } }),
  row(902, "IFCSIUNIT", "GRAM", { UnitType: { value: "MASSUNIT" }, Prefix: { value: "KILO" } }),
  row(903, "IFCSIUNIT", "KELVIN", { UnitType: { value: "THERMODYNAMICTEMPERATUREUNIT" } }),
  row(904, "IFCSIUNIT", "SECOND", { UnitType: { value: "TIMEUNIT" } }),
  row(905, "IFCDERIVEDUNIT", undefined, { UnitType: { value: "THERMALTRANSMITTANCEUNIT" } }),
] });

describe("a thermal transmittance needs a declared SI unit", () => {
  const wall = (): Record<number, ItemData> => ({
    1: row(1, "IFCWALL", "W1", { IsDefinedBy: [row(10, "IFCPROPERTYSET", "Pset_WallCommon")] }),
    10: row(10, "IFCPROPERTYSET", "Pset_WallCommon", { HasProperties: [value(11, "ThermalTransmittance", 0.35, U), value(12, "IsExternal", true, "IFCBOOLEAN")] }),
  });
  const facts = (units: ItemData | null) => {
    const items: Record<number, ItemData> = units ? { ...wall(), 900: units } : wall();
    const { read } = store(items);
    return readStated(read, [{ id: 1, ifcClass: "IFCWALL" }], units ? [900] : []).get(1);
  };

  it("reads it over kilograms, kelvin and seconds, whatever the length unit", () => {
    expect(facts(siUnits())).toEqual({ name: "W1", isExternal: true, uValueWPerM2K: 0.35 });
    const feet = siUnits();
    (feet.Units as ItemData[])[0] = row(901, "IFCCONVERSIONBASEDUNIT", "FOOT", { UnitType: { value: "LENGTHUNIT" } });
    expect(facts(feet)?.uValueWPerM2K).toBe(0.35);
  });

  it.each([
    ["no unit assignment", null],
    ["no declared thermal transmittance unit", { ...siUnits(), Units: (siUnits().Units as ItemData[]).slice(0, 4) }],
    ["mass in pounds", { ...siUnits(), Units: (siUnits().Units as ItemData[]).map((u, i) => i === 1 ? row(902, "IFCCONVERSIONBASEDUNIT", "POUND", { UnitType: { value: "MASSUNIT" } }) : u) }],
    ["temperature in degrees Fahrenheit", { ...siUnits(), Units: (siUnits().Units as ItemData[]).map((u, i) => i === 2 ? row(903, "IFCCONVERSIONBASEDUNIT", "FAHRENHEIT", { UnitType: { value: "THERMODYNAMICTEMPERATUREUNIT" } }) : u) }],
    ["grams, not kilograms", { ...siUnits(), Units: (siUnits().Units as ItemData[]).map((u, i) => i === 1 ? row(902, "IFCSIUNIT", "GRAM", { UnitType: { value: "MASSUNIT" } }) : u) }],
    ["a thermal unit that is not a derived unit", { ...siUnits(), Units: (siUnits().Units as ItemData[]).map((u, i) => i === 4 ? row(905, "IFCCONTEXTDEPENDENTUNIT", "U", { UnitType: { value: "THERMALTRANSMITTANCEUNIT" } }) : u) }],
  ])("leaves it out with %s, and still says the wall is external", (_case, units) => {
    expect(facts(units)).toEqual({ name: "W1", isExternal: true });
  });

  it("never takes two unit assignments as one", () => {
    const { read } = store({ 900: siUnits(), 950: siUnits() });
    expect(statesSiThermalUnit(read, [900, 950])).toBe(false);
    expect(statesSiThermalUnit(read, [900])).toBe(true);
  });
});

describe("what is read, and what is never opened", () => {
  const items: Record<number, ItemData> = {
    900: siUnits(),
    // A window whose own set says internal, on a type that says external with a U-value and solar heat gain.
    1: row(1, "IFCWINDOW", "Window 1", { IsDefinedBy: [row(20, "IFCWINDOWSTYLE", "Fixed 4x5"), row(10, "IFCPROPERTYSET", "Pset_WindowCommon"), row(13, "IFCPROPERTYSET", "Pset_ManufacturerTypeInformation")],
      ContainedInStructure: [row(40, "IFCBUILDINGSTOREY", "Level 2")], FillsVoids: [row(50, "IFCOPENINGELEMENT")] }),
    10: row(10, "IFCPROPERTYSET", "Pset_WindowCommon", { HasProperties: [value(11, "IsExternal", false, "IFCBOOLEAN")] }),
    13: row(13, "IFCPROPERTYSET", "Pset_ManufacturerTypeInformation", { HasProperties: [value(14, "Manufacturer", "Example Glass Co", "IFCLABEL")] }),
    20: row(20, "IFCWINDOWSTYLE", "Fixed 4x5", { HasPropertySets: [row(21, "IFCPROPERTYSET", "Pset_WindowCommon"), row(24, "IFCPROPERTYSET", "Analytical Properties"), row(27, "IFCPROPERTYSET", "Pset_DoorWindowGlazingType"), row(29, "IFCELEMENTQUANTITY", "Pset_WindowCommon")] }),
    21: row(21, "IFCPROPERTYSET", "Pset_WindowCommon", { HasProperties: [value(22, "IsExternal", true, "IFCBOOLEAN"), value(23, "ThermalTransmittance", 1.9, U)] }),
    24: row(24, "IFCPROPERTYSET", "Analytical Properties", { HasProperties: [value(25, "Heat Transfer Coefficient (U)", 3.7, U), value(26, "Solar Heat Gain Coefficient", 0.78, "IFCREAL")] }),
    27: row(27, "IFCPROPERTYSET", "Pset_DoorWindowGlazingType", { HasProperties: [value(28, "SolarHeatGainTransmittance", 0.4, "IFCNORMALISEDRATIOMEASURE")] }),
    50: row(50, "IFCOPENINGELEMENT", "Opening", { VoidsElements: [row(60, "IFCWALL", "Wall")] }),
    // A room as a common design tool writes it: the number in Name, the name in LongName, occupancy in its own set.
    2: row(2, "IFCSPACE", "204", { LongName: { value: "  Gymnasium ", type: "IFCLABEL" }, Decomposes: [row(40, "IFCBUILDINGSTOREY", "Level 2")],
      IsDefinedBy: [row(30, "IFCPROPERTYSET", "Identity Data")] }),
    30: row(30, "IFCPROPERTYSET", "Identity Data", { HasProperties: [value(31, "Occupancy", "A-3 Assembly", "IFCTEXT"), value(32, "Comments", "private note", "IFCTEXT")] }),
    3: row(3, "IFCSPACE", "C1"),
    4: row(4, "IFCFURNITURE", "Desk", { IsDefinedBy: [row(10, "IFCPROPERTYSET", "Pset_WindowCommon")] }),
    5: row(5, "IFCWALL", undefined, { IsDefinedBy: [row(70, "IFCPROPERTYSET", "Pset_WallCommon")] }),
    70: row(70, "IFCPROPERTYSET", "Pset_WallCommon", { HasProperties: [value(71, "ThermalTransmittance", 0.3, "IFCREAL"), value(72, "IsExternal", "yes", "IFCLABEL")] }),
    6: row(6, "IFCWINDOW", "Window 2", { IsDefinedBy: [row(80, "IFCPROPERTYSET", "Analytical Properties")] }),
    80: row(80, "IFCPROPERTYSET", "Analytical Properties", { HasProperties: [value(81, "Solar Heat Gain Coefficient", 40, "IFCREAL"), value(82, "Heat Transfer Coefficient (U)", 2.1, U)] }),
  };
  const classes = ["IFCWINDOW", "IFCSPACE", "IFCSPACE", "IFCFURNITURE", "IFCWALL", "IFCWINDOW"];
  const { read, asked } = store(items);
  const facts = readStated(read, classes.map((ifcClass, i) => ({ id: i + 1, ifcClass })), [900]);

  it("an occurrence's own statement overrides its type's, and a standard set outranks a tool's own", () => {
    expect(facts.get(1)).toEqual({
      name: "Window 1", typeName: "Fixed 4x5", storey: "Level 2", isExternal: false, uValueWPerM2K: 1.9, shgc: 0.4, hostGlobalId: "guid-60",
    });
  });

  it("a room's Name is its number and its LongName its name; with no LongName the Name serves as both", () => {
    expect(facts.get(2)).toEqual({ name: "Gymnasium", number: "204", storey: "Level 2", occupancyType: "A-3 Assembly" });
    expect(facts.get(3)).toEqual({ name: "C1", number: "C1" });
  });

  it("a value of the wrong kind is not a reading", () => {
    // A plain real is not a thermal transmittance, "yes" is not a boolean, and 40 is a percentage, not a coefficient.
    expect(facts.get(5)).toEqual({});
    expect(facts.get(6)).toEqual({ name: "Window 2", uValueWPerM2K: 2.1 });
  });

  it("other elements get their name only, and no set outside the short list is ever opened", () => {
    expect(facts.get(4)).toEqual({ name: "Desk" });
    const opened = (relation: string) => asked.filter((ask) => ask.relations.includes(relation)).flatMap((ask) => ask.ids);
    expect(opened("IsDefinedBy")).not.toContain(4);
    expect(opened("HasProperties").sort((a, b) => a - b)).toEqual([10, 21, 24, 27, 30, 70, 80]);
    // The manufacturer's set, the quantity set that shares a wanted name, and the room's free-text comment stay behind.
    expect(JSON.stringify([...facts])).not.toMatch(/Example Glass Co|private note|Manufacturer/);
  });
});
