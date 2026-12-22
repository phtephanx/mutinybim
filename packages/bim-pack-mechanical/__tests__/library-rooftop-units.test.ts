// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * The library's rooftop units list their components once, on the type. The
 * flow sheet's picture and the coil load both read that list. The only things
 * left to say on a project are where the return air comes from and how much
 * air the relief lets out.
 */
import {
  asElementId, asRevision, builtinPartType, builtinPartTypes, DEFAULT_SETTINGS, executeCommand, resolveConnectors, SCHEMATIC_ROLE_GLYPH_POINT, withUpgradePolicy,
  type Command, type ModelState, type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { contribute, definePack, MECHANICAL_MANIFEST, PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { evaluateAnalyticalDesignDaySpaces } from "@permitzip/bim-pack-thermal";
import { evaluateUnitCoolingLoad, unitDescription, unitsServingSpaces, type UnitCoolingCheck } from "../src";
import { Drawing } from "../src/automation/drawing-paper";
import { drawUnitPicture } from "../src/automation/drawing-unit";
import { MECHANICAL_SCHEMATIC_GLYPHS } from "../src/diagrams/schematic-glyphs";

const PACKS = PackSet.create([definePack(MECHANICAL_MANIFEST, [contribute(SCHEMATIC_ROLE_GLYPH_POINT, MECHANICAL_SCHEMATIC_GLYPHS)])]);
const id = asElementId;
const GENERIC = "builtin:rtu-5-ton@3";
const GAS = "builtin:rtu-5-ton-carrier-48fcda06-5-ton-gas-heat@2";
const COOLING_ONLY = "builtin:rtu-5-ton-carrier-50fc-a06-5-ton-cooling-only@2";
const OPEN_TO_PLENUM: Command = { type: "set_parameters", id: "rtu", scope: "instance", connectorDispositions: { return: { status: "open_as_designed", reason: "Open to the ceiling plenum" } } };

function definitionOf(typeId: string): PartTypeDefinition {
  const entry = builtinPartType(typeId);
  if (!entry) throw new Error(`${typeId} is not in the library`);
  return entry.definition;
}

/** One 8 m x 8 m room below a rooftop unit. */
function building(partType: PartTypeDefinition, more: readonly Command[] = []): ModelState {
  let model: ModelState = { modelId: "unit", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  const commands: Command[] = [
    { type: "create_level", levelId: id("L1"), name: "Level 1", elevationMm: 0 },
    { type: "create_level", levelId: id("roof"), name: "Roof", elevationMm: 4000 },
    {
      type: "set_site_location",
      location: { latitudeDeg: 37.5, longitudeDeg: -77.4, elevationMm: 0, timeZoneOffsetHours: -5, label: "Sample town" },
      designConditions: [{ id: "summer", label: "Summer", season: "summer", basis: "cooling_dry_bulb", dryBulbC: 35, wetBulbC: 24.4, month: 7, day: 21 }],
    },
    { type: "create_space", spaces: [{ spaceId: id("sp"), levelId: id("L1"), number: "101", name: "Room", ceilingHeightMm: 3000, outline: [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 8000 }, { x: 0, y: 8000 }] }] },
    { type: "place_part", partId: id("rtu"), typeId: id("test:rtu@1"), levelId: id("roof"), position: { x: 0, y: 0 }, mark: "RTU-1", partType },
    { type: "create_zone", zoneId: id("z"), name: "Zone", purpose: "thermal", spaceIds: [id("sp")], servedBy: id("rtu") },
    ...more,
  ];
  for (const command of commands) {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
    model = result.model;
  }
  return model;
}

function check(model: ModelState): UnitCoolingCheck {
  const served = unitsServingSpaces(model.elements, new Set(["sp"]))[0];
  if (!served) throw new Error("RTU-1 serves the room");
  return evaluateUnitCoolingLoad(model.elements, { served, spaces: evaluateAnalyticalDesignDaySpaces({ model }).spaces, multiZone: null });
}

/** The picture the flow sheet draws of the placed unit. */
function picture(model: ModelState) {
  const type = model.elements["test:rtu@1"];
  const unit = unitDescription(model.elements, "rtu");
  if (type?.kind !== "part_type" || !unit) throw new Error("RTU-1 is placed");
  const paper = new Drawing("n");
  const drawn = withPackSet(PACKS, () => drawUnitPicture(paper, { def: type.definition, unit, values: {}, returnCfm: unit.airflow.return.cfm, outlets: { cfm: unit.airflow.supply.cfm, count: 1 } }));
  const words = paper.items.flatMap((i) => (i.shape === "text" ? [i.lines.map((l) => l.text).join("")] : []));
  return { unit, sections: [...(drawn?.sections.keys() ?? [])], words, text: words.join(" | ") };
}

const withRelief = (definition: PartTypeDefinition, relief_cfm: number): PartTypeDefinition => ({ ...definition, typeValues: { ...definition.typeValues, relief_cfm } });

it("offers the generic rooftop unit and its two products", () => {
  expect(builtinPartTypes().map((t) => t.id).filter((t) => t.startsWith("builtin:rtu-5-ton")).sort()).toEqual([GAS, COOLING_ONLY, GENERIC]);
});

describe.each([GENERIC, GAS, COOLING_ONLY])("%s", (typeId) => {
  const definition = definitionOf(typeId);

  it("returns the supply less the outdoor air", () => {
    const flow = (values?: Record<string, number>) => Object.fromEntries(resolveConnectors({ ...definition, typeValues: { ...definition.typeValues, ...values } }).map((c) => [c.id, c.flow]));
    expect(flow()).toMatchObject({ supply: 2000, outdoor_air: 400, return: 1600 });
    expect(flow({ supply_cfm: 1750, outdoor_cfm: 350 })).toMatchObject({ supply: 1750, outdoor_air: 350, return: 1400 });
  });

  it("has a picture and a coil load from the same components, once its return is open to the plenum", () => {
    const asPlaced = building(definition);
    expect(check(asPlaced).reason).toBe("Connect the return duct, or mark the return port as open if it takes air from the rooms or the ceiling plenum.");

    const open = building(definition, [OPEN_TO_PLENUM]);
    const { load, reason } = check(open);
    expect(reason).toBeNull();
    expect(load).toMatchObject({ supplyCfm: 2000, outdoorAirCfm: 400, returnAirCfm: 1600, reliefAirCfm: 0, openReturn: true });

    const drawn = picture(open);
    expect([...drawn.sections].sort()).toEqual((definition.sections ?? []).map((s) => s.id).sort());
    expect(drawn.text).toContain("CEILING PLENUM");
    expect(drawn.text).not.toContain("DON'T BALANCE");

    // One list: take the coil off the type and both lose it.
    const without = building({ ...definition, sections: [], sectionLinks: [] }, [OPEN_TO_PLENUM]);
    expect(check(without).load).toBeNull();
    expect(picture(without).text).toContain("COMPONENTS NOT LISTED");
  });

  it("has the same coil load with the return ducted to a grille", () => {
    const outlet = resolveConnectors(definition).find((c) => c.id === "return");
    const ducted = check(building(definition, [
      { type: "place_part", partId: id("rg"), typeId: id("test:grille@1"), levelId: id("L1"), position: { x: 4000, y: 0 }, mark: "RG-1", partType: definitionOf("builtin:return-grille-24@1") },
      {
        type: "route_run", idPrefix: "ra", levelId: id("L1"), domain: "duct", size: { shape: "rect", width: outlet?.width ?? 600, height: outlet?.height ?? 300 }, elevationMm: 2000, insulation: null,
        system: { id: id("sys-ra"), kind: "return_air", name: "Return" }, from: { kind: "part", partId: id("rtu"), connectorId: "return" }, points: [], to: { kind: "part", partId: id("rg"), connectorId: "neck" },
      },
    ]));
    expect(ducted.reason).toBeNull();
    expect(ducted.load?.peak.totalW).toBeCloseTo(check(building(definition, [OPEN_TO_PLENUM])).load?.peak.totalW ?? 0, 6);
  });
});

it.each([GAS, COOLING_ONLY])("%s takes relief out of the return for both the picture and the coil load", (typeId) => {
  const plain = check(building(definitionOf(typeId), [OPEN_TO_PLENUM])).load;
  const model = building(withRelief(definitionOf(typeId), 100), [OPEN_TO_PLENUM]);
  const { load } = check(model);
  expect(load).toMatchObject({ returnAirCfm: 1700, reliefAirCfm: 100, outdoorAirCfm: 400 });
  // Relief leaves before the air mixes, so the coil sees the same air.
  expect(load?.peak).toEqual(plain?.peak);
  const { unit, words, text } = picture(model);
  expect(unit).toMatchObject({ relief: "barometric", returnPath: "plenum" });
  expect(words[words.indexOf("RELIEF") + 1]).toBe("100");
  expect(words[words.indexOf("RECIRCULATION") + 1]).toBe("1,600");
  expect(text).not.toContain("DON'T BALANCE");
});

it("draws gas heat only on the units that have it", () => {
  const heat = (typeId: string) => unitDescription(building(definitionOf(typeId)).elements, "rtu")?.heat?.medium ?? null;
  expect([GENERIC, GAS, COOLING_ONLY].map(heat)).toEqual(["gas", "gas", null]);
});

it("keeps the earlier versions for the models that hold them", () => {
  for (const old of ["builtin:rtu-5-ton@1", "builtin:rtu-5-ton@2", GAS.replace("@2", "@1"), COOLING_ONLY.replace("@2", "@1")]) {
    const definition = definitionOf(old);
    expect(definition.sections).toBeUndefined();
    expect(definition.typeValues.relief_cfm).toBeUndefined();
    expect(resolveConnectors(definition).find((c) => c.id === "return")?.flow).toBe(2000);
  }
});
