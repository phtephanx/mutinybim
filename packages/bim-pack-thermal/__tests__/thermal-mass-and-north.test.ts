// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * Unit tests for permitzip/mutinybim#853:
 * 1. Thermal-mass EnergyPlus `Material` compilation from authored `material.id` + structural thickness
 * 2. Two-layer composite (`Material` + residual `Material:NoMass`) compilation preserving both U-factor and thermal mass
 * 3. Backwards-compatible `Material:NoMass` fallback when no mass-bearing catalog material is authored
 * 4. True North (`Building.north_axis`, true compass bearing/azimuth) vs Plan North cardinal separation
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  DEFAULT_SETTINGS,
  DEFAULT_SITE,
  SITE_ID,
  asElementId,
  describePlanOrientation,
  planAzimuthToTrueAzimuthDeg,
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
  compileModelToEpJson,
  evaluateAnalyticalDesignDaySpaces,
  extractThermalEnvelopeAndAssumptions,
  validateEpJsonDocument,
} from "../src";

beforeAll(() => {
  installFirstPartyAddOns();
});

const REV0 = 0 as ModelState["revision"];

function makeModel(elementsList: readonly BimElement[], id = "sample-warehouse"): ModelState {
  const elements: Record<string, BimElement> = {};
  for (const el of elementsList) elements[el.id] = el;
  return {
    modelId: id,
    revision: REV0,
    elements,
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

function makeLevel(id: string, name: string, elevationMm: number): Level {
  return {
    id: asElementId(id),
    kind: "level",
    version: 1,
    authoredRev: {},
    name,
    elevationMm,
    buildingStory: true,
  };
}

function makeSite(opts: { readonly trueNorthDeg?: number; readonly planNorthLabel?: string } = {}): SiteElement {
  return {
    ...DEFAULT_SITE,
    id: asElementId(SITE_ID),
    version: 1,
    authoredRev: {},
    trueNorthDeg: opts.trueNorthDeg ?? 0,
    ...(opts.planNorthLabel ? { planNorthLabel: opts.planNorthLabel } : {}),
    location: {
      latitudeDeg: 37.54,
      longitudeDeg: -77.43,
      elevationMm: 50_000,
      timeZoneOffsetHours: -5,
      label: "Demo Site",
    },
    climate: {
      climateZone: "4A",
      stationId: "DEMO",
      stationName: "Demo Weather Station",
    },
  };
}

function makeElementType(
  id: string,
  name: string,
  forKinds: readonly string[],
  values: Readonly<Record<string, string | number | boolean>>,
): ElementTypeElement {
  return {
    id: asElementId(id),
    kind: "element_type",
    version: 1,
    authoredRev: {},
    name,
    forKinds,
    values,
  };
}

function makeWall(
  id: string,
  levelId: ElementId,
  start: Vec2,
  end: Vec2,
  opts: {
    readonly thickness?: number;
    readonly height?: number;
    readonly typeId?: string;
    readonly values?: Readonly<Record<string, string | number | boolean>>;
  } = {},
): Wall {
  return {
    id: asElementId(id),
    kind: "wall",
    version: 1,
    authoredRev: {},
    partition: { level: "L1", zone: "Z1", discipline: "architecture" },
    start,
    end,
    thickness: opts.thickness ?? 200,
    height: opts.height ?? 3000,
    wallType: "Exterior Wall",
    placement: {
      kind: "line",
      levelId,
      start,
      end,
      startOffsetMm: 0,
      endOffsetMm: 0,
      lateral: "center",
      vertical: "bottom",
    },
    ...(opts.typeId ? { typeId: asElementId(opts.typeId) } : {}),
    ...(opts.values ? { values: opts.values } : {}),
  };
}

function makeSlab(
  id: string,
  levelId: ElementId,
  outline: readonly Vec2[],
  opts: {
    readonly thickness?: number;
    readonly typeId?: string;
    readonly values?: Readonly<Record<string, string | number | boolean>>;
  } = {},
): Slab {
  return {
    id: asElementId(id),
    kind: "slab",
    version: 1,
    authoredRev: {},
    partition: { level: "L1", zone: "Z1", discipline: "architecture" },
    outline,
    thickness: opts.thickness ?? 150,
    placement: {
      kind: "area",
      levelId,
      outline,
      offsetMm: 0,
      vertical: "top",
    },
    ...(opts.typeId ? { typeId: asElementId(opts.typeId) } : {}),
    ...(opts.values ? { values: opts.values } : {}),
  };
}

function makeRectRoom(opts: {
  readonly walls: {
    readonly south?: Parameters<typeof makeWall>[4];
    readonly east?: Parameters<typeof makeWall>[4];
    readonly north?: Parameters<typeof makeWall>[4];
    readonly west?: Parameters<typeof makeWall>[4];
  };
  readonly slab?: Parameters<typeof makeSlab>[3];
  readonly extraElements?: readonly BimElement[];
  readonly site?: Parameters<typeof makeSite>[0];
  readonly modelId?: string;
}): ModelState {
  const level = makeLevel("L1", "Level 1", 0);
  const p0: Vec2 = { x: 0, y: 0 };
  const p1: Vec2 = { x: 10_000, y: 0 };
  const p2: Vec2 = { x: 10_000, y: 6_000 };
  const p3: Vec2 = { x: 0, y: 6_000 };

  const wSouth = makeWall("w-south", level.id, p0, p1, opts.walls.south);
  const wEast = makeWall("w-east", level.id, p1, p2, opts.walls.east);
  const wNorth = makeWall("w-north", level.id, p2, p3, opts.walls.north);
  const wWest = makeWall("w-west", level.id, p3, p0, opts.walls.west);

  const slab = makeSlab("slab-l1", level.id, [p0, p1, p2, p3], opts.slab);

  const space: Space = {
    id: asElementId("sp-101"),
    kind: "space",
    version: 1,
    authoredRev: {},
    number: "101",
    name: "Sample Bay",
    levelId: level.id,
    origin: { kind: "drawn" },
    ceilingHeightMm: 3000,
    bounds: {
      kind: "bounded",
      levelId: level.id,
      seed: { x: 5_000, y: 3_000 },
      outline: [p0, p1, p2, p3],
      boundary: [
        { elementId: wSouth.id, start: p0, end: p1 },
        { elementId: wEast.id, start: p1, end: p2 },
        { elementId: wNorth.id, start: p2, end: p3 },
        { elementId: wWest.id, start: p3, end: p0 },
      ],
    },
  };

  return makeModel(
    [level, makeSite(opts.site), ...(opts.extraElements ?? []), wSouth, wEast, wNorth, wWest, slab, space],
    opts.modelId ?? "sample-warehouse",
  );
}

describe("Thermal-mass Material compilation (#853)", () => {
  it("compiles an uninsulated heavy masonry wall (brick_red + 200 mm) and concrete slab as mass-bearing EnergyPlus Material objects", () => {
    const brickType = makeElementType("type-brick", "8\" Uninsulated Red Brick", ["wall"], {
      "material.id": "architecture.brick_red",
    });
    const slabType = makeElementType("type-concrete-slab", "6\" Cast-in-Place Concrete Slab", ["slab"], {
      "material.id": "architecture.concrete_slab",
    });

    const model = makeRectRoom({
      extraElements: [brickType, slabType],
      walls: {
        south: { thickness: 200, typeId: "type-brick" },
        east: { thickness: 200, typeId: "type-brick" },
        north: { thickness: 200, typeId: "type-brick" },
        west: { thickness: 200, typeId: "type-brick" },
      },
      slab: { thickness: 150, typeId: "type-concrete-slab" },
    });

    const compiled = compileModelToEpJson(model);
    const validation = validateEpJsonDocument(compiled.epJson);
    expect(validation.errors).toEqual([]);
    expect(validation.ok).toBe(true);

    const doc = compiled.epJson as Record<string, Record<string, Record<string, unknown>>>;
    const materials = doc.Material ?? {};
    const noMass = doc["Material:NoMass"] ?? {};
    const constructions = doc.Construction ?? {};

    // Heavy masonry wall compiled as full EnergyPlus Material (not Material:NoMass)
    const brickMat = materials["architecture.brick_red_t200"];
    expect(brickMat).toBeDefined();
    expect(brickMat?.thickness).toBe(0.2);
    expect(brickMat?.conductivity).toBe(0.72);
    expect(brickMat?.density).toBe(1920);
    expect(brickMat?.specific_heat).toBe(840);
    expect(brickMat?.roughness).toBe("MediumRough");
    expect(brickMat?.solar_absorptance).toBe(0.84);
    expect(noMass["architecture.brick_red_t200"]).toBeUndefined();

    const brickConst = constructions["Const_Mass_architecture.brick_red_t200"];
    expect(brickConst).toEqual({ outside_layer: "architecture.brick_red_t200" });

    // Concrete slab compiled as full EnergyPlus Material
    const slabMat = materials["architecture.concrete_slab_t150"];
    expect(slabMat).toBeDefined();
    expect(slabMat?.thickness).toBe(0.15);
    expect(slabMat?.conductivity).toBe(1.7);
    expect(slabMat?.density).toBe(2400);
    expect(slabMat?.specific_heat).toBe(880);

    // Envelope summary surfaces real thermalMassMode, areal heat capacity, and authored U-value
    const report = extractThermalEnvelopeAndAssumptions(model);
    const brickRow = report.assemblies.find((a) => a.assemblyName === "8\" Uninsulated Red Brick");
    expect(brickRow).toBeDefined();
    expect(brickRow?.epConstructionName).toBe("Const_Mass_architecture.brick_red_t200");
    expect(brickRow?.thermalMassMode).toBe("material_mass");
    expect(brickRow?.thermalSource).toBe("Authored");
    // Areal heat capacity = 0.2 m * 1920 kg/m³ * 840 J/(kg·K) = 322,560 J/(m²·K)
    expect(brickRow?.heatCapacityJPerM2K).toBeCloseTo(322_560, 0);
    // Overall U = 1 / (0.2 / 0.72 + 0.17) = 2.233 W/(m²·K)
    expect(brickRow?.uValueSi).toBeCloseTo(2.233, 2);

    const slabRow = report.assemblies.find((a) => a.assemblyName === "6\" Cast-in-Place Concrete Slab");
    expect(slabRow?.thermalMassMode).toBe("material_mass");
    // Areal heat capacity = 0.15 m * 2400 kg/m³ * 880 J/(kg·K) = 316,800 J/(m²·K)
    expect(slabRow?.heatCapacityJPerM2K).toBeCloseTo(316_800, 0);
  });

  it("compiles an insulated masonry wall (brick_red + 200 mm + explicit R-3.5) as a 2-layer composite preserving both U-factor and thermal mass", () => {
    const insulatedBrickType = makeElementType("type-brick-insul", "Insulated Red Brick Assembly", ["wall"], {
      "material.id": "architecture.brick_red",
      "architecture.r_value": 3.5,
    });

    const model = makeRectRoom({
      extraElements: [insulatedBrickType],
      walls: {
        south: { thickness: 200, typeId: "type-brick-insul" },
        east: { thickness: 200, typeId: "type-brick-insul" },
        north: { thickness: 200, typeId: "type-brick-insul" },
        west: { thickness: 200, typeId: "type-brick-insul" },
      },
    });

    const compiled = compileModelToEpJson(model);
    const validation = validateEpJsonDocument(compiled.epJson);
    expect(validation.errors).toEqual([]);
    expect(validation.ok).toBe(true);

    const doc = compiled.epJson as Record<string, Record<string, Record<string, unknown>>>;
    const materials = doc.Material ?? {};
    const noMass = doc["Material:NoMass"] ?? {};
    const constructions = doc.Construction ?? {};

    // Bare brick R = 0.2 / 0.72 = 0.2778 m²·K/W -> residual insulation R = 3.5 - 0.2778 = 3.222 m²·K/W
    const compConst = constructions["Const_Composite_architecture.brick_red_t200_R3_5"];
    expect(compConst).toBeDefined();
    expect(compConst?.outside_layer).toBe("architecture.brick_red_t200");
    expect(compConst?.layer_2).toBe("Mat_NoMass_Insul_R3_222");

    const brickMat = materials["architecture.brick_red_t200"];
    const insulMat = noMass["Mat_NoMass_Insul_R3_222"];
    expect(brickMat?.thickness).toBe(0.2);
    expect(brickMat?.conductivity).toBe(0.72);
    expect(brickMat?.density).toBe(1920);
    expect(brickMat?.specific_heat).toBe(840);
    expect(insulMat?.thermal_resistance).toBeCloseTo(3.222, 3);

    // Combined steady-state resistance matches target R = 3.5 m²·K/W (+ 0.17 films -> U = 0.2725 W/(m²·K))
    const totalMaterialR =
      (brickMat!.thickness as number) / (brickMat!.conductivity as number) +
      (insulMat!.thermal_resistance as number);
    expect(totalMaterialR).toBeCloseTo(3.5, 2);

    const report = extractThermalEnvelopeAndAssumptions(model);
    const row = report.assemblies.find((a) => a.assemblyName === "Insulated Red Brick Assembly");
    expect(row?.thermalMassMode).toBe("composite_mass");
    expect(row?.heatCapacityJPerM2K).toBeCloseTo(322_560, 0);
    expect(row?.uValueSi).toBeCloseTo(1 / (3.5 + 0.17), 3);
  });

  it("preserves Material:NoMass (Const_NoMass_R*) when bare scalar R-value has no mass-bearing catalog material", () => {
    const bareRType = makeElementType("type-bare-r4", "Generic R-23 Wall", ["wall"], {
      "architecture.r_value": 4.0,
    });
    const noPropsMatType = makeElementType("type-metal-r5", "Standing-Seam Wall", ["wall"], {
      "material.id": "architecture.standing_seam_metal",
      "architecture.r_value": 5.0,
    });

    const model = makeRectRoom({
      extraElements: [bareRType, noPropsMatType],
      walls: {
        south: { thickness: 200, typeId: "type-bare-r4" },
        east: { thickness: 200, typeId: "type-metal-r5" },
        north: { thickness: 200 }, // no material, no R/U -> default
        west: { thickness: 200, typeId: "type-bare-r4" },
      },
    });

    const compiled = compileModelToEpJson(model);
    expect(validateEpJsonDocument(compiled.epJson).ok).toBe(true);

    const doc = compiled.epJson as Record<string, Record<string, Record<string, unknown>>>;
    const constructions = doc.Construction ?? {};
    const noMass = doc["Material:NoMass"] ?? {};

    expect(constructions["Const_NoMass_R4"]).toEqual({ outside_layer: "Mat_NoMass_R4" });
    expect(noMass["Mat_NoMass_R4"]?.thermal_resistance).toBe(4);
    expect(constructions["Const_NoMass_R5"]).toEqual({ outside_layer: "Mat_NoMass_R5" });
    expect(noMass["Mat_NoMass_R5"]?.thermal_resistance).toBe(5);
    expect(doc.Material).toBeUndefined();

    const report = extractThermalEnvelopeAndAssumptions(model);
    const bareRow = report.assemblies.find((a) => a.assemblyName === "Generic R-23 Wall");
    const metalRow = report.assemblies.find((a) => a.assemblyName === "Standing-Seam Wall");
    const defaultRow = report.assemblies.find((a) => a.epConstructionName === "Const_ExteriorWall_Default");

    expect(bareRow?.thermalMassMode).toBe("no_mass");
    expect(bareRow?.heatCapacityJPerM2K).toBe(0);
    expect(metalRow?.thermalMassMode).toBe("no_mass");
    expect(metalRow?.heatCapacityJPerM2K).toBe(0);
    expect(defaultRow?.thermalMassMode).toBe("default");
    expect(defaultRow?.heatCapacityJPerM2K).toBe(0);
  });

  it("reports layered_mass mode and summed areal heat capacity for explicit MaterialLayerSet assemblies", () => {
    const cavitySet: MaterialLayerSet = {
      id: "brick-cavity-wall",
      layers: [
        { materialId: "architecture.brick_red", thicknessMm: 100, function: "finish" },
        { materialId: "architecture.batt_insulation", thicknessMm: 100, function: "insulation" },
        { materialId: "architecture.gypsum_partition", thicknessMm: 16, function: "finish" },
      ],
    };
    const layerSets = new Map<string, MaterialLayerSet>([[cavitySet.id, cavitySet]]);

    const cavityType = makeElementType("type-cavity", "Brick Cavity Wall", ["wall"], {
      "material.layer_set": "brick-cavity-wall",
    });

    const model = makeRectRoom({
      extraElements: [cavityType],
      walls: {
        south: { thickness: 216, typeId: "type-cavity" },
        east: { thickness: 216, typeId: "type-cavity" },
        north: { thickness: 216, typeId: "type-cavity" },
        west: { thickness: 216, typeId: "type-cavity" },
      },
    });

    const report = extractThermalEnvelopeAndAssumptions(model, { materialLayerSets: layerSets });
    expect(validateEpJsonDocument(report.compiled.epJson).ok).toBe(true);

    const row = report.assemblies.find((a) => a.assemblyName === "Brick Cavity Wall");
    expect(row?.epConstructionName).toBe("Const_LayerSet_brick-cavity-wall");
    expect(row?.thermalMassMode).toBe("layered_mass");
    // 0.1*1920*840 + 0.1*45*840 + 0.016*800*1090 = 161280 + 3780 + 13952 = 179012 J/(m²·K)
    expect(row?.heatCapacityJPerM2K).toBeCloseTo(179_012, 0);
  });
});

describe("True North vs Plan North separation (#853)", () => {
  it.each([36.24, -36.24, 0])("uses the EnergyPlus building rotation for design-day solar at %s°", (trueNorthDeg) => {
    const model = makeRectRoom({ site: { trueNorthDeg }, walls: {} });
    const compiled = compileModelToEpJson(model);
    const base = makeRectRoom({ walls: {} });
    expect(compiled.buildingNorthAxisDeg).toBeCloseTo((360 - trueNorthDeg) % 360, 4);
    const relative = evaluateAnalyticalDesignDaySpaces({ model });
    // Repeat on an unrotated site with the surface bearings already in the true frame.
    const absolute = evaluateAnalyticalDesignDaySpaces({
      model: base,
      boundaries: {
        ...compiled.boundaries,
        spaces: compiled.boundaries.spaces.map((space) => ({
          ...space,
          surfaces: space.surfaces.map((surface) => ({
            ...surface,
            azimuthDeg: (surface.azimuthDeg + compiled.buildingNorthAxisDeg) % 360,
          })),
        })),
      },
    });
    expect(relative.spaces).toHaveLength(1);
    expect(relative.spaces[0]!.coolingTotalW).toBeGreaterThan(0);
    expect(relative.spaces[0]!.coolingTotalW).toBe(absolute.spaces[0]!.coolingTotalW);
    expect(relative.spaces[0]!.heatingTotalW).toBe(absolute.spaces[0]!.heatingTotalW);
  });

  it("flows SiteElement.trueNorthDeg (36.24°) into EnergyPlus Building.north_axis while keeping Plan cardinals and True azimuths cleanly separated", () => {
    const southBrick = makeElementType("type-south-brick", "South Facade Brick", ["wall"], {
      "material.id": "architecture.brick_red",
    });

    const model = makeRectRoom({
      site: { trueNorthDeg: 36.24 },
      extraElements: [southBrick],
      walls: {
        south: { thickness: 200, typeId: "type-south-brick" },
        east: { thickness: 200, values: { "architecture.r_value": 3.0 } },
        north: { thickness: 200, values: { "architecture.r_value": 3.0 } },
        west: { thickness: 200, values: { "architecture.r_value": 3.0 } },
      },
    });

    const report = extractThermalEnvelopeAndAssumptions(model);
    const doc = report.compiled.epJson as Record<string, Record<string, Record<string, unknown>>>;
    const building = Object.values(doc.Building ?? {})[0];

    // EnergyPlus Building.north_axis is CW from True North to Building +Y (= -trueNorthDeg mod 360)
    expect(building?.north_axis).toBe(323.76);
    expect(report.compiled.buildingNorthAxisDeg).toBe(323.76);
    expect(validateEpJsonDocument(report.compiled.epJson).ok).toBe(true);

    // Simulation basis preserves True North rotation alongside Plan North mapping
    expect(report.simulationBasis.trueNorthDeg).toBe(36.24);
    expect(report.simulationBasis.isRotatedFromTrueNorth).toBe(true);
    expect(report.simulationBasis.planNorthLabel).toBe("Plan North");
    expect(report.simulationBasis.planToTrueCardinalMap.N.trueCardinal).toBe("NW");
    expect(report.simulationBasis.planToTrueCardinalMap.N.trueAzimuthDeg).toBe(323.76);
    expect(report.simulationBasis.planToTrueCardinalMap.E.trueCardinal).toBe("NE");
    expect(report.simulationBasis.planToTrueCardinalMap.E.trueAzimuthDeg).toBe(53.76);
    expect(report.simulationBasis.planToTrueCardinalMap.S.trueCardinal).toBe("SE");
    expect(report.simulationBasis.planToTrueCardinalMap.S.trueAzimuthDeg).toBe(143.76);
    expect(report.simulationBasis.planToTrueCardinalMap.S.trueBearingLabel).toBe("SE (144° True)");
    expect(report.simulationBasis.planToTrueCardinalMap.W.trueCardinal).toBe("SW");
    expect(report.simulationBasis.planToTrueCardinalMap.W.trueAzimuthDeg).toBe(233.76);

    // Plan-south wall stays bucketed under Plan South while reporting exact True SE (144° True) bearing
    const southOriRow = report.byOrientation.find((o) => o.orientation === "South");
    expect(southOriRow).toBeDefined();
    expect(southOriRow?.planCardinal).toBe("S");
    expect(southOriRow?.trueCardinal).toBe("SE");
    expect(southOriRow?.trueAzimuthDeg).toBe(143.76);
    expect(southOriRow?.trueBearingLabel).toBe("SE (144° True)");
    expect(southOriRow?.displayLabel).toBe("South (Plan) / SE (144° True)");
    // 10 m × 3 m = 30 m² (only Plan South + North are 30 m², East + West are 18 m²)
    expect(southOriRow?.grossAreaM2).toBeCloseTo(30, 1);

    const southAsm = report.assemblies.find((a) => a.assemblyName === "South Facade Brick");
    expect(southAsm?.orientations).toEqual(["South"]);
    expect(southAsm?.planCardinals).toEqual(["S"]);
    expect(southAsm?.trueCardinals).toEqual(["SE"]);
    expect(southAsm?.trueBearings).toEqual(["SE (144° True)"]);

    const southSurf = report.surfaces.find((s) => s.assemblyName === "South Facade Brick");
    expect(southSurf?.planOrientation).toBe("South");
    expect(southSurf?.planCardinal).toBe("S");
    expect(southSurf?.planAzimuthDeg).toBe(180);
    expect(southSurf?.trueCardinal).toBe("SE");
    expect(southSurf?.trueAzimuthDeg).toBe(143.76);
    expect(southSurf?.trueBearingLabel).toBe("SE (144° True)");
    expect(southSurf?.orientationDisplayLabel).toBe("South (Plan) / SE (144° True)");
  });

  it("keeps concise labels for unrotated sites and supports custom planNorthLabel and negative rotations", () => {
    const unrotated = describePlanOrientation(180, { trueNorthDeg: 0 });
    expect(unrotated.isRotatedFromTrueNorth).toBe(false);
    expect(unrotated.planCardinal).toBe("S");
    expect(unrotated.trueCardinal).toBe("S");
    expect(unrotated.trueAzimuthDeg).toBe(180);
    expect(unrotated.displayLabel).toBe("S (180° True)");

    const customLabel = describePlanOrientation(180, { trueNorthDeg: 36.24, planNorthLabel: "Grid North" });
    expect(customLabel.isRotatedFromTrueNorth).toBe(true);
    expect(customLabel.displayLabel).toBe("S (Grid North) / SE (144° True)");

    const negRotated = describePlanOrientation(0, { trueNorthDeg: -20 });
    expect(negRotated.planCardinal).toBe("N");
    expect(negRotated.trueAzimuthDeg).toBe(20);
    expect(negRotated.trueCardinal).toBe("N");
    expect(planAzimuthToTrueAzimuthDeg(30, 30)).toBe(0);
    expect(planAzimuthToTrueAzimuthDeg(350, 30)).toBe(320);
  });
});

describe("Slab edge thickenings leave the thermal inputs of a slab as they were", () => {
  const walls = { south: { thickness: 200 }, east: { thickness: 200 }, north: { thickness: 200 }, west: { thickness: 200 } };
  const slabType = makeElementType("type-concrete-slab", "6\" Cast-in-Place Concrete Slab", ["slab"], { "material.id": "architecture.concrete_slab" });
  const plain = () => makeRectRoom({ extraElements: [slabType], walls, slab: { thickness: 150, typeId: "type-concrete-slab" } });

  /** The same model with turned-down edges on its slab: stored on the slab, never on its thickness, outline or type. */
  function turnedDown(): ModelState {
    const model = plain();
    const slab = model.elements["slab-l1"] as Slab;
    const south = { from: { x: 0, y: 0 }, to: { x: 10_000, y: 0 }, ordinal: 0, edgeCount: 1, vertexCount: 4 };
    const east = { from: { x: 10_000, y: 0 }, to: { x: 10_000, y: 6_000 }, ordinal: 1, edgeCount: 1, vertexCount: 4 };
    const next: Slab = {
      ...slab,
      edgeThickenings: [
        { id: "south", run: south, widthMm: 400, depthMm: 500, profile: "rectangular" },
        { id: "east", run: east, widthMm: 300, depthMm: 450, profile: "tapered", bottomWidthMm: 150 },
      ],
    };
    return { ...model, elements: { ...model.elements, [slab.id]: next } };
  }

  it("compiles the same EnergyPlus document, with the same mass layer, thickness and areas", () => {
    const before = compileModelToEpJson(plain());
    const after = compileModelToEpJson(turnedDown());
    expect(validateEpJsonDocument(after.epJson).ok).toBe(true);
    expect(after.epJson).toEqual(before.epJson);
    const doc = after.epJson as Record<string, Record<string, Record<string, unknown>>>;
    // Still a 150 mm slab (the edge concrete is not averaged into it).
    expect(doc.Material?.["architecture.concrete_slab_t150"]?.thickness).toBe(0.15);
    expect(Object.keys(doc.Material ?? {}).filter((name) => name.startsWith("architecture.concrete_slab"))).toEqual(["architecture.concrete_slab_t150"]);
  });

  it("reports the same envelope assemblies and surfaces", () => {
    const before = extractThermalEnvelopeAndAssumptions(plain());
    const after = extractThermalEnvelopeAndAssumptions(turnedDown());
    expect(after).toEqual(before);
  });

  it("solves the same design-day loads", () => {
    const loads = (model: ModelState) => evaluateAnalyticalDesignDaySpaces({ model });
    expect(loads(turnedDown())).toEqual(loads(plain()));
  });
});
