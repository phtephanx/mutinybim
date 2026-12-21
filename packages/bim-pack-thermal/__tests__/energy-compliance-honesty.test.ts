// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Energy and compliance honesty:
 * 1. A wall's `material.layer_set` drives its EnergyPlus construction and U/R.
 * 2. An incomplete layer set never yields a made-up R: its missing layers are named.
 * 3. A site with no climate zone is located from its latitude/longitude, or warned about loudly.
 * 4. IECC 2021 C402.1.4 / C402.4 limits by climate zone and Group R column, beside ASHRAE 90.1.
 * 5. A glass wall compiles as fenestration and counts toward window-to-wall ratio.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  DEFAULT_SETTINGS,
  DEFAULT_SITE,
  SITE_ID,
  asElementId,
  materialOf,
  type BimElement,
  type ElementId,
  type ElementTypeElement,
  type Level,
  type MaterialLayerSet,
  type ModelState,
  type SiteElement,
  type Slab,
  type Space,
  type Vec2,
  type Wall,
} from "@permitzip/bim-kernel";
import {
  R_AIR_FILMS_SI,
  compileModelToEpJson,
  extractThermalEnvelopeAndAssumptions,
  iecc2021EnvelopeLimits,
  resolveSiteClimate,
  validateEpJsonDocument,
} from "../src";

beforeAll(() => {
  installFirstPartyAddOns();
});

const REV0 = 0 as ModelState["revision"];
/** 1 Btu/(h·ft²·°F) in W/(m²·K). */
const IP_TO_SI_U = 5.678263;

function makeModel(elementsList: readonly BimElement[], id = "honesty-sample"): ModelState {
  const elements: Record<string, BimElement> = {};
  for (const el of elementsList) elements[el.id] = el;
  return { modelId: id, revision: REV0, elements, connections: [], settings: DEFAULT_SETTINGS };
}

function makeLevel(): Level {
  return { id: asElementId("L1"), kind: "level", version: 1, authoredRev: {}, name: "Level 1", elevationMm: 0, buildingStory: true };
}

type SiteOpts = {
  readonly climateZone?: string;
  readonly location?: { readonly latitudeDeg: number; readonly longitudeDeg: number } | null;
};

function makeSite(opts: SiteOpts = {}): SiteElement {
  const base: SiteElement = { ...DEFAULT_SITE, id: asElementId(SITE_ID), version: 1, authoredRev: {}, trueNorthDeg: 0 };
  const { location: _l, climate: _c, ...rest } = base as SiteElement & { location?: unknown; climate?: unknown };
  const loc = opts.location === undefined ? { latitudeDeg: 25.8, longitudeDeg: -80.3 } : opts.location;
  return {
    ...(rest as SiteElement),
    ...(loc ? { location: { ...loc, elevationMm: 2_000, timeZoneOffsetHours: -5, label: "Sample Site" } } : {}),
    ...(opts.climateZone ? { climate: { climateZone: opts.climateZone } } : {}),
  } as SiteElement;
}

function makeType(id: string, forKinds: readonly string[], values: Readonly<Record<string, string | number | boolean>>): ElementTypeElement {
  return { id: asElementId(id), kind: "element_type", version: 1, authoredRev: {}, name: id, forKinds, values };
}

function makeWall(id: string, levelId: ElementId, start: Vec2, end: Vec2, thickness: number, typeId?: string): Wall {
  return {
    id: asElementId(id),
    kind: "wall",
    version: 1,
    authoredRev: {},
    partition: { level: "L1", zone: "Z1", discipline: "architecture" },
    start,
    end,
    thickness,
    height: 3000,
    wallType: "Exterior Wall",
    placement: { kind: "line", levelId, start, end, startOffsetMm: 0, endOffsetMm: 0, lateral: "center", vertical: "bottom" },
    ...(typeId ? { typeId: asElementId(typeId) } : {}),
  };
}

/**
 * A 10 m × 6 m single room. The south wall uses `southType`; the other three
 * use `otherType` (both optional).
 */
function makeRoom(opts: {
  readonly southType?: string;
  readonly otherType?: string;
  readonly thickness?: number;
  readonly types?: readonly BimElement[];
  readonly site?: SiteOpts;
}): ModelState {
  const level = makeLevel();
  const p0: Vec2 = { x: 0, y: 0 };
  const p1: Vec2 = { x: 10_000, y: 0 };
  const p2: Vec2 = { x: 10_000, y: 6_000 };
  const p3: Vec2 = { x: 0, y: 6_000 };
  const t = opts.thickness ?? 250;
  const ws = makeWall("w-south", level.id, p0, p1, t, opts.southType);
  const we = makeWall("w-east", level.id, p1, p2, t, opts.otherType);
  const wn = makeWall("w-north", level.id, p2, p3, t, opts.otherType);
  const ww = makeWall("w-west", level.id, p3, p0, t, opts.otherType);
  const slab: Slab = {
    id: asElementId("slab-l1"),
    kind: "slab",
    version: 1,
    authoredRev: {},
    partition: { level: "L1", zone: "Z1", discipline: "architecture" },
    outline: [p0, p1, p2, p3],
    thickness: 150,
    placement: { kind: "area", levelId: level.id, outline: [p0, p1, p2, p3], offsetMm: 0, vertical: "top" },
  };
  const space: Space = {
    id: asElementId("sp-101"),
    kind: "space",
    version: 1,
    authoredRev: {},
    number: "101",
    name: "Sample Unit",
    levelId: level.id,
    origin: { kind: "drawn" },
    ceilingHeightMm: 3000,
    bounds: {
      kind: "bounded",
      levelId: level.id,
      seed: { x: 5_000, y: 3_000 },
      outline: [p0, p1, p2, p3],
      boundary: [
        { elementId: ws.id, start: p0, end: p1 },
        { elementId: we.id, start: p1, end: p2 },
        { elementId: wn.id, start: p2, end: p3 },
        { elementId: ww.id, start: p3, end: p0 },
      ],
    },
  };
  return makeModel([level, makeSite(opts.site), ...(opts.types ?? []), ws, we, wn, ww, slab, space]);
}

function layeredR(set: MaterialLayerSet): number {
  let r = 0;
  for (const l of set.layers) {
    const k = materialOf(l.materialId)?.thermalConductivityWPerMK;
    if (typeof k !== "number") throw new Error(`${l.materialId} has no conductivity`);
    r += l.thicknessMm / 1000 / k;
  }
  return r;
}

const STUCCO_SET_ID = "architecture.ext_wall_stucco_r20";

describe("layer sets drive EnergyPlus constructions", () => {
  it("compiles a wall's material.layer_set as one layer per material, not a single full-thickness mass", () => {
    const stuccoType = makeType("type-stucco", ["wall"], { "material.layer_set": STUCCO_SET_ID });
    const model = makeRoom({ southType: "type-stucco", otherType: "type-stucco", thickness: 278, types: [stuccoType], site: { climateZone: "1A" } });
    const compiled = compileModelToEpJson(model);
    expect(validateEpJsonDocument(compiled.epJson).errors).toEqual([]);

    const south = [...compiled.surfaceThermalAssemblies.values()].find((a) => a.layerSetId === STUCCO_SET_ID);
    expect(south).toBeDefined();
    expect(south?.thermalMassMode).toBe("layered_mass");
    expect(south?.constructionName.startsWith(`Const_LayerSet_${STUCCO_SET_ID}`)).toBe(true);
    expect(south?.layers.map((l) => l.materialId)).toEqual([
      "architecture.stucco_white",
      "architecture.batt_insulation",
      "architecture.concrete",
      "architecture.gypsum_partition",
    ]);
    // Old code: one 254-278 mm stucco_white mass layer, U ≈ 0.337 Btu/(h·ft²·°F).
    expect(south?.layers.some((l) => l.materialId === "architecture.stucco_white" && (l.thicknessM ?? 0) > 0.1)).toBe(false);

    // Worked example: R = Σ t/k + air films, using each layer's catalogue conductivity.
    const set = { id: STUCCO_SET_ID, layers: [
      { materialId: "architecture.stucco_white", thicknessMm: 22 },
      { materialId: "architecture.batt_insulation", thicknessMm: 140 },
      { materialId: "architecture.concrete", thicknessMm: 100 },
      { materialId: "architecture.gypsum_partition", thicknessMm: 16 },
    ] };
    const expectedU = 1 / (layeredR(set) + R_AIR_FILMS_SI);
    expect(south?.uValueWPerM2K).toBeCloseTo(expectedU, 2);
    expect(south!.uValueWPerM2K / IP_TO_SI_U).toBeLessThan(0.1);

    const doc = compiled.epJson as Record<string, Record<string, Record<string, unknown>>>;
    const cons = doc.Construction?.[south!.constructionName];
    expect(cons).toBeDefined();
    expect(Object.keys(cons ?? {}).length).toBe(4);

    const report = extractThermalEnvelopeAndAssumptions(model);
    const row = report.assemblies.find((a) => a.category === "Exterior Wall");
    expect(row?.thermalSource).toBe("Layer Set");
    expect(row?.thermalMassMode).toBe("layered_mass");
    expect(row?.uValueSi).toBeCloseTo(expectedU, 2);
  });

  it("retains distinct submillimetre layers and their heat capacity in the emitted construction", () => {
    const thicknesses = [0.5, 0.51, 0.025];
    const set: MaterialLayerSet = {
      id: "test.thin",
      layers: thicknesses.map((thicknessMm) => ({ materialId: "architecture.concrete", thicknessMm })),
    };
    const type = makeType("type-thin", ["wall"], { "material.layer_set": set.id });
    const model = makeRoom({ southType: "type-thin", types: [type], site: { climateZone: "1A" } });
    const compiled = compileModelToEpJson(model, { materialLayerSets: new Map([[set.id, set]]) });
    const wall = [...compiled.surfaceThermalAssemblies.values()].find((a) => a.layerSetId === set.id)!;
    const doc = compiled.epJson as Record<string, Record<string, Record<string, unknown>>>;
    const construction = doc.Construction![wall.constructionName]!;
    const materials = ["outside_layer", "layer_2", "layer_3"].map((field) => doc.Material![String(construction[field])]!);
    expect(materials.map((m) => m.thickness)).toEqual(thicknesses.map((mm) => mm / 1000));
    expect(wall.massThicknessMm).toBeCloseTo(1.035, 6);
    const heat = materials.reduce((sum, m) => sum + Number(m.thickness) * Number(m.density) * Number(m.specific_heat), 0);
    expect(Math.abs(heat - wall.heatCapacityJPerM2K)).toBeLessThan(0.16);
    expect(wall.totalRSiM2KPerW).toBeCloseTo(layeredR(set) + R_AIR_FILMS_SI, 4);
    expect(validateEpJsonDocument(compiled.epJson).errors).toEqual([]);
  });

  it.each([
    { count: 9, targetU: 0.25, reduced: false },
    { count: 10, targetU: 0.25, reduced: true },
    { count: 10, targetU: undefined, reduced: false },
    { count: 11, targetU: undefined, reduced: true },
  ])("reconstructs emitted R with $count layers and target U $targetU", ({ count, targetU, reduced }) => {
    const set: MaterialLayerSet = {
      id: "test.multi",
      layers: Array.from({ length: count }, () => ({ materialId: "architecture.concrete", thicknessMm: 20 })),
    };
    const type = makeType("type-multi", ["wall"], {
      "material.layer_set": set.id,
      ...(targetU ? { "architecture.thermal_transmittance": targetU } : {}),
    });
    const model = makeRoom({ southType: "type-multi", types: [type], site: { climateZone: "1A" } });
    const compiled = compileModelToEpJson(model, { materialLayerSets: new Map([[set.id, set]]) });
    const wall = [...compiled.surfaceThermalAssemblies.values()].find((a) => a.layerSetId === set.id)!;
    const doc = compiled.epJson as Record<string, Record<string, Record<string, unknown>>>;
    const layerNames = Object.values(doc.Construction![wall.constructionName]!).map(String);
    let emittedR = R_AIR_FILMS_SI;
    for (const layerName of layerNames) {
      const mat = doc.Material?.[layerName];
      emittedR += mat ? Number(mat.thickness) / Number(mat.conductivity) : Number(doc["Material:NoMass"]![layerName]!.thermal_resistance);
    }
    expect(wall.totalRSiM2KPerW).toBeCloseTo(emittedR, 3);
    expect(wall.uValueWPerM2K).toBeCloseTo(1 / emittedR, 3);
    expect(emittedR).toBeCloseTo(targetU ? 1 / targetU : layeredR(set) + R_AIR_FILMS_SI, 2);
    expect(layerNames).toHaveLength(10);
    if (reduced) {
      expect(wall.layerSetIssue).toMatch(/11 layers.*10/);
      expect(wall.warnings.join(" ")).toMatch(/without thermal mass/);
      expect(wall.reducedLayers).toEqual({ first: 10, last: 11 });
      expect(wall.layers.filter((l) => l.kind === "material")).toHaveLength(9);
      expect(wall.heatCapacityJPerM2K).toBeCloseTo(wall.layers[0]!.heatCapacityJPerM2K * 9);
      const report = extractThermalEnvelopeAndAssumptions(model, { materialLayerSets: new Map([[set.id, set]]) });
      const row = report.assemblies.find((a) => a.epConstructionName === wall.constructionName);
      expect(row).toMatchObject({ compliance: "N/A", codeLimit: "Not checked (reduced layers)" });
      expect(report.warnings.join(" ")).toMatch(/Layers 10–11.*approximate/);
    } else {
      expect(wall.layerSetIssue).toBeUndefined();
      expect(wall.heatCapacityJPerM2K).toBeGreaterThan(0);
    }
  });

  it("an incomplete layer set names its missing layers and never reports a made-up R", () => {
    const incomplete: MaterialLayerSet = {
      id: "test.incomplete_wall",
      layers: [
        { materialId: "architecture.stucco_white", thicknessMm: 22 },
        { materialId: "test.unregistered_board", thicknessMm: 100 },
      ],
    };
    const type = makeType("type-incomplete", ["wall"], { "material.layer_set": incomplete.id });
    const model = makeRoom({ southType: "type-incomplete", types: [type], site: { climateZone: "1A" } });
    const compiled = compileModelToEpJson(model, { materialLayerSets: new Map([[incomplete.id, incomplete]]) });

    const south = [...compiled.surfaceThermalAssemblies.values()].find((a) => a.layerSetId === incomplete.id);
    expect(south).toBeDefined();
    expect(south?.constructionName.startsWith("Const_LayerSet_")).toBe(false);
    expect(south?.layerSetMissing?.map((m) => [m.layer, m.materialId, m.missing])).toEqual([[2, "test.unregistered_board", "material"]]);
    expect(south?.warnings.join(" ")).toMatch(/test\.unregistered_board/);
    // Old code summed only the stucco layer: a partial R presented as the wall's.
    const partialU = 1 / (0.022 / (materialOf("architecture.stucco_white")?.thermalConductivityWPerMK ?? 1) + R_AIR_FILMS_SI);
    expect(south?.uValueWPerM2K).not.toBeCloseTo(partialU, 2);
  });
});

describe("site climate is never silently 4A", () => {
  it("estimates the zone from the nearest reference station and warns", () => {
    const model = makeRoom({ site: { location: { latitudeDeg: 26.35, longitudeDeg: -80.16 } } });
    const climate = resolveSiteClimate(model);
    expect(climate.climateZone).toBe("1A");
    expect(climate.source).toBe("nearest_reference_station");
    expect(climate.stationRef).toBe("tmyx:1A:miami");
    expect(climate.warning).toMatch(/estimated 1A/);

    const report = extractThermalEnvelopeAndAssumptions(model);
    expect(report.simulationBasis.climateZone).toBe("1A");
    expect(report.simulationBasis.climateZoneSource).toBe("nearest_reference_station");
    expect(report.warnings.join(" ")).toMatch(/estimated 1A/);
  });

  it("warns loudly when nothing locates the site, and when design days are the generic defaults", () => {
    const model = makeRoom({ site: { location: null } });
    const climate = resolveSiteClimate(model);
    expect(climate.source).toBe("assumed_default");
    expect(climate.warning).toMatch(/CLIMATE ZONE NOT SET/);
    const compiled = compileModelToEpJson(model);
    expect(compiled.climate.source).toBe("assumed_default");
    expect(compiled.defaultDesignDays).toBe(true);
    expect(compiled.warnings.join(" ")).toMatch(/CLIMATE ZONE NOT SET/);
    expect(compiled.warnings.join(" ")).toMatch(/DEFAULT DESIGN DAYS/);
  });

  it("an authored zone wins and carries no warning", () => {
    const climate = resolveSiteClimate(makeRoom({ site: { climateZone: "2a" } }));
    expect(climate).toEqual({ climateZone: "2A", source: "authored" });
  });
});

describe("IECC 2021 C402 prescriptive limits", () => {
  it("reads Table C402.1.4 and C402.4 by climate zone and the Group R column", () => {
    const r1 = iecc2021EnvelopeLimits("1A", "group_r");
    expect(r1).not.toBeNull();
    expect(r1?.wallMaxUIp.mass).toBe(0.151);
    expect(r1?.wallMaxUIp.wood_framed_and_other).toBe(0.064);
    expect(r1?.wallMaxUIp.metal_framed).toBe(0.077);
    expect(r1?.roofMaxUIp.insulation_above_deck).toBe(0.039);
    expect(r1?.roofMaxUIp.attic_and_other).toBe(0.027);
    expect(r1?.windowMaxUIp).toBe(0.5);
    expect(r1?.windowMaxShgc).toBe(0.23);
    expect(r1?.maxWwrPct).toBe(30);
    expect(r1?.maxWwrPctWithDaylightControls).toBe(40);
    expect(r1?.rValueWords?.roof.insulation_above_deck).toBe("R-25ci");

    // The two columns differ where the table differs: roof above deck in CZ 0-1, mass wall in CZ 2.
    expect(iecc2021EnvelopeLimits("1A", "all_other")?.roofMaxUIp.insulation_above_deck).toBe(0.048);
    expect(iecc2021EnvelopeLimits("2A", "group_r")?.wallMaxUIp.mass).toBe(0.123);
    expect(iecc2021EnvelopeLimits("2A", "all_other")?.wallMaxUIp.mass).toBe(0.151);
    // Marine 4 shares the CZ 5 column; CZ 7 allows no daylight-control WWR increase.
    expect(iecc2021EnvelopeLimits("4C", "all_other")?.wallMaxUIp.mass).toBe(0.09);
    expect(iecc2021EnvelopeLimits("7", "all_other")?.maxWwrPctWithDaylightControls).toBeUndefined();
    expect(iecc2021EnvelopeLimits("9Z", "all_other")).toBeNull();
  });

  it("worked example: a U-0.140 mass wall passes IECC 2021 CZ 1A Group R (0.151) and exceeds ASHRAE 90.1-2019 CZ 1A (0.124)", () => {
    // 200 mm concrete (≈ 460 kg/m², above the 35 lb/ft² = 171 kg/m² mass-wall threshold of C402.2.2)
    // with an authored U-value of 0.140 Btu/(h·ft²·°F) = 0.795 W/(m²·K).
    const massType = makeType("type-mass", ["wall"], {
      "material.id": "architecture.concrete",
      "architecture.thermal_transmittance": 0.14 * IP_TO_SI_U,
    });
    const model = makeRoom({ southType: "type-mass", otherType: "type-mass", thickness: 200, types: [massType], site: { climateZone: "1A" } });

    const ashrae = extractThermalEnvelopeAndAssumptions(model);
    const ashraeWall = ashrae.assemblies.find((a) => a.category === "Exterior Wall");
    expect(ashraeWall?.uValueIp).toBeCloseTo(0.14, 3);
    expect(ashraeWall?.codeBasis).toBe("ashrae_90_1_2019");
    expect(ashraeWall?.codeLimit).toBe("U<=0.124");
    expect(ashraeWall?.compliance).toBe("EXCEEDS");

    const iecc = extractThermalEnvelopeAndAssumptions(model, { codeBasis: "iecc_2021", occupancy: "group_r" });
    const ieccWall = iecc.assemblies.find((a) => a.category === "Exterior Wall");
    expect(ieccWall?.codeBasis).toBe("iecc_2021");
    expect(ieccWall?.codeClass).toBe("mass wall");
    expect(ieccWall?.codeLimit).toBe("U<=0.151 (mass wall)");
    expect(ieccWall?.compliance).toBe("PASS");
    expect(ieccWall?.ashrae901Limit).toBe("U<=0.124");
    expect(iecc.simulationBasis.codeLimits.label).toBe("IECC 2021 C402.1.4 / C402.4 (Group R)");
    expect(iecc.totals.maxWwrPct).toBe(30);
  });

  it("without an occupancy the IECC check says it used the all-other column", () => {
    const model = makeRoom({ site: { climateZone: "1A" } });
    const report = extractThermalEnvelopeAndAssumptions(model, { codeBasis: "iecc_2021" });
    expect(report.simulationBasis.codeLimits.occupancy).toBe("all_other");
    expect(report.warnings.join(" ")).toMatch(/occupancy not given/);
  });
});

describe("glass walls are fenestration", () => {
  it.each([
    { shgc: 0.229, expected: "PASS", needsTolerance: false },
    { shgc: 0.231, expected: "PASS", needsTolerance: true },
    { shgc: 0.234, expected: "EXCEEDS", needsTolerance: false },
  ])("checks SHGC $shgc against 0.23 before rounding the row", ({ shgc, expected, needsTolerance }) => {
    const glassType = makeType("type-glass", ["wall"], {
      "material.id": "architecture.curtain_wall_glass",
      "architecture.thermal_transmittance": 2.27,
      "architecture.shgc": shgc,
    });
    const model = makeRoom({ southType: "type-glass", types: [glassType], site: { climateZone: "1A" } });
    for (const sourcePrecision of [false, true]) {
      const report = extractThermalEnvelopeAndAssumptions(model, { codeBasis: "iecc_2021", occupancy: "group_r", sourcePrecision });
      const row = report.assemblies.find((a) => a.category === "Window / Glazing");
      expect(row?.compliance).toBe(expected);
      expect(row?.usedComparisonTolerance ?? false).toBe(needsTolerance);
      expect(row?.shgc).toBeCloseTo(sourcePrecision ? shgc : 0.23, 6);
    }
  });

  it.each([0, 1])("withholds the glazing verdict when SHGC %s requires an export fallback", (shgc) => {
    const type = makeType("type-glass", ["wall"], {
      "material.id": "architecture.curtain_wall_glass",
      "architecture.thermal_transmittance": 2.27,
      "architecture.shgc": shgc,
    });
    const model = makeRoom({ southType: "type-glass", types: [type], site: { climateZone: "1A" } });
    const report = extractThermalEnvelopeAndAssumptions(model, { codeBasis: "iecc_2021", occupancy: "group_r" });
    expect(report.assemblies.find((row) => row.category === "Window / Glazing"))
      .toMatchObject({ compliance: "N/A", codeLimit: "Not checked (invalid glazing)" });
    expect(report.warnings.join(" ")).toMatch(/SHGC.*simulation only/);
  });

  it("a curtain-wall glass wall compiles a window and counts toward WWR", () => {
    const glassType = makeType("type-glass", ["wall"], {
      "material.id": "architecture.curtain_wall_glass",
      "architecture.thermal_transmittance": 2.27,
      "architecture.shgc": 0.25,
    });
    const model = makeRoom({ southType: "type-glass", types: [glassType], site: { climateZone: "1A" } });
    const compiled = compileModelToEpJson(model);
    expect(validateEpJsonDocument(compiled.epJson).errors).toEqual([]);
    const doc = compiled.epJson as Record<string, Record<string, Record<string, unknown>>>;
    const windows = Object.entries(doc["FenestrationSurface:Detailed"] ?? {}).filter(([name]) => name.endsWith("_Glazing"));
    expect(windows).toHaveLength(1);
    expect(windows[0]?.[1].surface_type).toBe("Window");
    expect(String(windows[0]?.[1].construction_name)).toMatch(/^Const_Window_U/);

    const report = extractThermalEnvelopeAndAssumptions(model, { codeBasis: "iecc_2021", occupancy: "group_r" });
    const glassRow = report.assemblies.find((a) => a.category === "Window / Glazing");
    expect(glassRow).toBeDefined();
    expect(glassRow?.shgc).toBeCloseTo(0.25, 2);
    expect(report.assemblies.filter((a) => a.category === "Exterior Wall").every((a) => a.shgc === undefined)).toBe(true);
    // South wall 10 m of 32 m perimeter, all glass: WWR ≈ 31 % (old code: 0 %).
    expect(report.totals.overallWwrPct).toBeGreaterThan(25);
    expect(report.totals.wwrCompliant).toBe(false);
  });
});

describe("IECC mass-wall class", () => {
  it("a wood cladding with an authored U is not a mass wall; a concrete wall is", () => {
    const cedar = makeType("type-cedar", ["wall"], { "material.id": "architecture.cedar_siding", "architecture.thermal_transmittance": 0.23 });
    const concrete = makeType("type-concrete", ["wall"], { "material.id": "architecture.concrete", "architecture.thermal_transmittance": 0.23 });
    const model = makeRoom({ southType: "type-cedar", otherType: "type-concrete", thickness: 254, types: [cedar, concrete], site: { climateZone: "1A" } });
    const report = extractThermalEnvelopeAndAssumptions(model, { codeBasis: "iecc_2021", occupancy: "group_r" });
    const classOf = (name: string) => report.assemblies.find((a) => a.category === "Exterior Wall" && a.assemblyName.includes(name))?.codeClass;
    expect(classOf("cedar")).toBe("wood-framed and other wall");
    expect(classOf("concrete")).toBe("mass wall");
  });
});
