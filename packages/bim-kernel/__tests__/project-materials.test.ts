/**
 * @jest-environment node
 *
 * Project materials and project layer sets: a model's own `kernel.material`
 * rows and assemblies, kept as catalog records. They are validated on the way
 * in (every layer and part body names a material in force), resolved by the
 * renderer's surface pick and the thermal calcs, renamed and deleted like
 * other catalog records, and undone exactly. A library material applied in a
 * model is copied into it first, so every client resolves it.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import {
  BUILTIN_PART_TYPES,
  applyLibraryMaterialCommand,
  assemblyThermalSummary,
  canonicalJson,
  layerSetIn,
  libraryMaterialBody,
  materialIn,
  projectAssetProvenance,
  projectLayerSets,
  projectMaterialEntryFromLibrary,
  projectMaterials,
  resolveElementSurfaceMaterial,
  type PartTypeDefinition,
} from "../src";
import { withModelStatePacks } from "../src/packs";
import { twoLevels, type Log } from "./a13a-fixtures";

beforeAll(() => {
  installFirstPartyAddOns();
});

const STUCCO = {
  type: "material",
  id: "project.white_stucco",
  name: "White stucco",
  category: "finish",
  color: "#f2efe8",
  roughness: 0.9,
  pattern: "concrete",
  textures: { tileWidthMm: 1200, tileHeightMm: 1200 },
  thermalConductivityWPerMK: 0.72,
  densityKgPerM3: 1860,
  specificHeatJPerKgK: 840,
  provenance: { author: "Example designer", license: "Apache-2.0" },
} as const;

const XPS = {
  type: "material",
  id: "project.xps_board",
  name: "XPS board",
  category: "insulation",
  color: "#b9d7ef",
  thermalConductivityWPerMK: 0.0288,
} as const;

const WALL_SET = {
  type: "material_layer_set",
  id: "project.stucco_ci_wall",
  name: "Stucco on 2 in. ci",
  layers: [
    { materialId: "project.white_stucco", thicknessMm: 22, function: "finish" },
    { materialId: "project.xps_board", thicknessMm: 50.8, function: "insulation" },
  ],
} as const;

function withMaterials(): Log {
  const m = twoLevels("project-materials");
  m.ok({ type: "save_catalog_entry", entry: STUCCO });
  m.ok({ type: "save_catalog_entry", entry: XPS });
  m.ok({ type: "save_catalog_entry", entry: WALL_SET });
  m.ok({ type: "create_elements", idPrefix: "w", kind: "wall", levelId: "L1", points: [{ x: 0, y: 0 }, { x: 6000, y: 0 }], closed: false, size: { thicknessMm: 200, heightMm: 3000 } });
  return m;
}

const inModel = <T>(m: Log, read: () => T): T => withModelStatePacks(m.head, read);

describe("project materials and layer sets", () => {
  it("saves a project material the resolvers read, with its look and thermal data", () => {
    const m = withMaterials();
    inModel(m, () => {
      const def = materialIn(m.head.elements, "project.white_stucco");
      expect(def).toMatchObject({ id: "project.white_stucco", color: "#f2efe8", pattern: "concrete", thermalConductivityWPerMK: 0.72, textures: { tileWidthMm: 1200 } });
      // Provenance is the record's, not the material's.
      expect(def).not.toHaveProperty("provenance");
      expect(projectAssetProvenance(m.head.elements, "project.white_stucco")).toEqual({ author: "Example designer", license: "Apache-2.0" });
      expect(projectMaterials(m.head).map((d) => d.id)).toEqual(["project.white_stucco", "project.xps_board"]);
      expect(projectLayerSets(m.head).map((s) => s.id)).toEqual(["project.stucco_ci_wall"]);
    });
  });

  it("refuses a malformed project material id and an unknown layer material, in words", () => {
    const m = twoLevels("pm-refusals");
    expect(m.refused({ type: "save_catalog_entry", entry: { ...STUCCO, id: "white stucco" } })).toMatch(/project\./);
    expect(m.refused({ type: "save_catalog_entry", entry: { ...WALL_SET, layers: [{ materialId: "project.nope", thicknessMm: 20 }] } })).toMatch(/Layer set project\.stucco_ci_wall, layer 1: "project\.nope" is not a material in this model/);
    // An add-on's material is a valid layer.
    m.ok({ type: "save_catalog_entry", entry: { ...WALL_SET, layers: [{ materialId: "architecture.cmu_concrete", thicknessMm: 194, function: "structure" }] } });
  });

  it("computes R and U from the project materials' conductivity", () => {
    const m = withMaterials();
    inModel(m, () => {
      const set = layerSetIn(m.head.elements, "project.stucco_ci_wall");
      expect(set?.layers).toHaveLength(2);
      const own = assemblyThermalSummary(set!, { elements: m.head.elements });
      // 0.13 + 0.04 films, 0.022/0.72 stucco, 0.0508/0.0288 XPS.
      expect(own.rSiM2KPerW).toBeCloseTo(0.17 + 0.022 / 0.72 + 0.0508 / 0.0288, 3);
      expect(own.missingThermalMaterials).toEqual([]);
      // Without the model's records the project layers have no conductivity: reported, not guessed.
      expect(assemblyThermalSummary(set!).missingThermalMaterials).toEqual(["project.white_stucco", "project.xps_board"]);
    });
  });

  it("an element with a project layer set renders with its exterior layer's material", () => {
    const m = withMaterials();
    m.ok({ type: "set_element_values", elementIds: ["w-1"], values: { "material.layer_set": "project.stucco_ci_wall" } });
    inModel(m, () => {
      const wall = m.head.elements["w-1"]!;
      expect(resolveElementSurfaceMaterial(m.head, wall)?.id).toBe("project.white_stucco");
    });
  });

  it("refuses deleting a material a layer set or an element names, and a rename carries every use", () => {
    const m = withMaterials();
    m.ok({ type: "set_element_values", elementIds: ["w-1"], values: { "material.id": "project.xps_board" } });
    expect(m.refused({ type: "delete_catalog_entry", entryType: "material", name: "project.white_stucco" })).toMatch(/used by layer set project\.stucco_ci_wall/);
    expect(m.refused({ type: "delete_catalog_entry", entryType: "material", name: "project.xps_board" })).toMatch(/used by 2/);
    m.ok({ type: "save_catalog_entry", entry: { ...XPS, id: "project.xps_ci" }, replaces: "project.xps_board" });
    const wall = m.head.elements["w-1"] as { values?: Record<string, unknown> };
    expect(wall.values?.["material.id"]).toBe("project.xps_ci");
    inModel(m, () => {
      expect(layerSetIn(m.head.elements, "project.stucco_ci_wall")?.layers.map((l) => l.materialId)).toEqual(["project.white_stucco", "project.xps_ci"]);
      expect(materialIn(m.head.elements, "project.xps_board")).toBeNull();
    });
  });

  it("undo of a save takes the record back out exactly", () => {
    const m = twoLevels("pm-undo");
    const before = canonicalJson(m.head.elements);
    const cs = m.ok({ type: "save_catalog_entry", entry: STUCCO });
    m.ok({ type: "undo", revision: cs.revision });
    expect(canonicalJson(m.head.elements)).toBe(before);
  });

  it("a part type's body must name a material in force; a project material counts", () => {
    const m = twoLevels("pm-parts");
    m.ok({ type: "save_catalog_entry", entry: STUCCO });
    const row = (BUILTIN_PART_TYPES as readonly { readonly id: string; readonly definition: PartTypeDefinition }[]).find((r) => r.id === "builtin:duplex-receptacle@1")!;
    const withBody = (material: string): PartTypeDefinition => ({
      ...row.definition,
      geometry: row.definition.geometry.map((g, i) => (i === 0 ? { ...g, material } : g)),
    });
    expect(m.refused({ type: "save_part_types", types: [{ typeId: "test:plate@1", definition: withBody("made.up_material") }] })).toMatch(/its body material "made\.up_material" is not a material in this model/);
    m.ok({ type: "save_part_types", types: [{ typeId: "test:plate@1", definition: withBody("project.white_stucco") }] });
    m.ok({ type: "save_part_types", types: [{ typeId: "test:plate@2", definition: withBody("architecture.cmu_concrete") }] });
  });
});

describe("library materials in a model", () => {
  // A hosted library row: colour as baseColor, thermal data in metadata, an image texture the record can't hold.
  const HOSTED = {
    id: "mat-6f1c",
    scope: "personal",
    name: "Coral stone",
    category: "masonry",
    baseColor: "#d9cdb0",
    pattern: "stone",
    roughness: 0.85,
    metalness: 0,
    license: "Apache-2.0",
    author: "Example designer",
    metadata: { thermalConductivityWPerMK: 1.3, densityKgPerM3: 2000, textures: { albedo: "https://assets.example.com/stone.png", tileWidthMm: 600 } },
  };

  it("Apply copies a library material into the model, so every client and the thermal calcs resolve it", () => {
    const m = withMaterials();
    const plan = inModel(m, () => applyLibraryMaterialCommand(m.head.elements, HOSTED, ["w-1"]));
    expect(plan).toMatchObject({ materialId: "project.mat_6f1c", copied: true, command: { type: "batch_edits" } });
    m.ok(plan!.command as unknown as { type: string });
    inModel(m, () => {
      const def = materialIn(m.head.elements, "project.mat_6f1c");
      expect(def).toMatchObject({ name: "Coral stone", color: "#d9cdb0", pattern: "stone", thermalConductivityWPerMK: 1.3, textures: { tileWidthMm: 600 } });
      expect(def?.textures).not.toHaveProperty("albedo");
      expect(projectAssetProvenance(m.head.elements, "project.mat_6f1c")).toEqual({ author: "Example designer", license: "Apache-2.0", source: { scope: "personal", itemId: "mat-6f1c" } });
      expect(resolveElementSurfaceMaterial(m.head, m.head.elements["w-1"]!)?.id).toBe("project.mat_6f1c");
      expect(assemblyThermalSummary({ id: "t", layers: [{ materialId: "project.mat_6f1c", thicknessMm: 100 }] }, { elements: m.head.elements }).missingThermalMaterials).toEqual([]);
      // Applying it again reuses the model's copy; an add-on's material is assigned as it is.
      expect(applyLibraryMaterialCommand(m.head.elements, HOSTED, ["w-1"])).toMatchObject({ copied: false, command: { type: "set_element_values" } });
      expect(applyLibraryMaterialCommand(m.head.elements, { id: "architecture.cmu_concrete", name: "CMU", color: "#999999" }, ["w-1"])).toMatchObject({ materialId: "architecture.cmu_concrete", copied: false });
    });
  });

  it("preserves optical data and support exclusions through project and library copies", () => {
    const m = withMaterials();
    const props = { pattern: "water", surfaceHatch: "water", ripples: "agitated", supportsPlacement: false, ior: 1.33, transmission: 0.75 };
    const plan = inModel(m, () => applyLibraryMaterialCommand(m.head.elements, { ...HOSTED, pattern: "water", metadata: props }, ["w-1"]));
    m.ok(plan!.command as unknown as { type: string });
    inModel(m, () => {
      const def = materialIn(m.head.elements, "project.mat_6f1c")!;
      expect(def).toMatchObject(props);
      const body = libraryMaterialBody(def, { scope: "personal" });
      expect(projectMaterialEntryFromLibrary({ ...body, id: "new-id" })?.entry).toMatchObject(props);
      expect(projectMaterialEntryFromLibrary(body.material)?.entry).toMatchObject(props);
    });
  });

  it("a row that isn't a material is not copied", () => {
    expect(projectMaterialEntryFromLibrary({ id: "x", name: "No colour" })).toBeNull();
    expect(projectMaterialEntryFromLibrary(null)).toBeNull();
  });

  it("a library save body carries credit and licence, never the model; a community proposal needs both", () => {
    const m = withMaterials();
    inModel(m, () => {
      const def = materialIn(m.head.elements, "project.white_stucco")!;
      const provenance = projectAssetProvenance(m.head.elements, def.id);
      const personal = libraryMaterialBody(def, { scope: "personal", provenance });
      expect(personal).toMatchObject({ scope: "personal", name: "White stucco", baseColor: "#f2efe8", license: "Apache-2.0", author: "Example designer", metadata: { thermalConductivityWPerMK: 0.72, textures: { tileWidthMm: 1200 } } });
      expect(JSON.stringify(personal)).not.toContain("project-materials");
      expect(() => libraryMaterialBody(def, { scope: "community", license: "MIT", author: "A" })).toThrow(/Apache-2\.0/);
      expect(() => libraryMaterialBody({ ...def }, { scope: "community", license: "Apache-2.0" })).toThrow(/author/);
      const copied = libraryMaterialBody(def, { scope: "community", provenance: { author: "A", license: "Apache-2.0", source: { scope: "personal", itemId: "mat-1" } } });
      expect(copied.metadata).not.toHaveProperty("copiedFrom");
    });
  });
});
