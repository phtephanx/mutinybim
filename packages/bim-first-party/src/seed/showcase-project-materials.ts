// SPDX-License-Identifier: Apache-2.0
import {
  assemblyThermalSummary,
  projectLayerSetOf,
  projectMaterialOf,
  type Command,
  type MaterialLayerSet,
  type ModelState,
} from "@permitzip/bim-kernel";

/**
 * A-501: the model's own materials and envelope assemblies. Every finish
 * and layered type on this sheet is a project record saved in the model
 * (`save_catalog_entry`), the same record `rendering.defineMaterial` and
 * `rendering.defineLayerSet` write from a script: no add-on and no code
 * change. A small sample pavilion uses them: three wall assemblies of
 * continuous insulation outboard of CMU, a cool roof over polyiso, a
 * cement-tile terrace and a reflecting pool finished in pool plaster. The
 * sheet's note is worked out from the model: R-value and U-factor of each
 * assembly from its materials' conductivity (ISO 6946 with air films), the
 * same figures `building.assemblyThermal` reports.
 *
 * The pavilion stands clear of the campus, in its own group shown only on
 * A-501, so it never bounds a room and the building's energy model is
 * unchanged. The stucco wall and cool roof records share their ids and
 * definitions with the `project-materials-assemblies` example: run here,
 * the example saves over them in place.
 */
const IN = 25.4;
const GROUP = "group-a501-project-materials";
const VIEW = "view-a501-project-materials-3d";
const PLAN = "view-a501-project-materials-plan";
const SHEET = "sheet-a501-project-materials";
export const PROJECT_MATERIALS_SHOWCASE_SHEET = SHEET;

/** R per inch (hr·ft²·°F/Btu per in., as data sheets print it) as conductivity, W/(m·K). */
const kFromRPerInch = (r: number) => Math.round((0.144228 / r) * 10_000) / 10_000;
const CREDIT = { author: "Showcase demo", license: "Apache-2.0" } as const;

/** The project's own materials: render look plus thermal data. Typical published values, for the demo. */
const MATERIALS = [
  {
    id: "project.white_stucco", name: "White lime stucco, sand finish", category: "finish",
    color: "#f1ede4", roughness: 0.92, pattern: "concrete", textures: { tileWidthMm: 1200, tileHeightMm: 1200, normalScale: 0.6 },
    thermalConductivityWPerMK: kFromRPerInch(0.2), densityKgPerM3: 1860, specificHeatJPerKgK: 840, solarReflectance: 0.78, thermalEmittance: 0.9,
    provenance: CREDIT,
  },
  {
    id: "project.shellstone_veneer", name: "Shellstone limestone veneer, honed", category: "masonry",
    color: "#e3d5b8", roughness: 0.85, pattern: "stone", textures: { tileWidthMm: 600, tileHeightMm: 300, normalScale: 1.2 },
    thermalConductivityWPerMK: 1.3, densityKgPerM3: 2000, specificHeatJPerKgK: 900, solarReflectance: 0.55, thermalEmittance: 0.9,
    provenance: CREDIT,
  },
  {
    id: "project.cypress_siding", name: "Cypress shiplap siding, clear oil", category: "wood",
    color: "#b98a5a", roughness: 0.7, pattern: "wood", textures: { tileWidthMm: 1200, tileHeightMm: 150 },
    thermalConductivityWPerMK: 0.1, densityKgPerM3: 460, specificHeatJPerKgK: 1630, solarReflectance: 0.35, thermalEmittance: 0.9,
    provenance: CREDIT,
  },
  {
    id: "project.cement_tile", name: "Encaustic cement tile, coastal blue", category: "finish",
    color: "#6a8fa3", roughness: 0.55, pattern: "tile", textures: { tileWidthMm: 200, tileHeightMm: 200 },
    thermalConductivityWPerMK: 1.0, densityKgPerM3: 2000, specificHeatJPerKgK: 840,
  },
  {
    id: "project.pool_plaster", name: "Pool plaster, white marcite", category: "finish",
    color: "#d9eef0", roughness: 0.35, pattern: "concrete", textures: { tileWidthMm: 900, tileHeightMm: 900, normalScale: 0.4 },
    thermalConductivityWPerMK: 0.9, densityKgPerM3: 2000, specificHeatJPerKgK: 840,
  },
  {
    id: "project.mortar_bed", name: "Mortar setting bed", category: "masonry",
    color: "#bdb6a8", roughness: 0.9, pattern: "concrete",
    thermalConductivityWPerMK: kFromRPerInch(0.2), densityKgPerM3: 1860, specificHeatJPerKgK: 840,
  },
  {
    id: "project.fluid_air_barrier", name: "Fluid-applied air barrier", category: "membrane",
    color: "#3d5a80", roughness: 0.6, thermalConductivityWPerMK: 0.2, densityKgPerM3: 1100, specificHeatJPerKgK: 1500,
  },
  {
    id: "project.xps_ci", name: "XPS continuous insulation board", category: "insulation",
    color: "#9fc6e8", roughness: 0.8, pattern: "insulation",
    thermalConductivityWPerMK: kFromRPerInch(5), densityKgPerM3: 30, specificHeatJPerKgK: 1500,
  },
  {
    id: "project.polyiso_roof", name: "Polyiso roof insulation", category: "insulation",
    color: "#e8d9a8", roughness: 0.85, pattern: "insulation",
    thermalConductivityWPerMK: kFromRPerInch(5.7), densityKgPerM3: 32, specificHeatJPerKgK: 1470,
  },
  {
    id: "project.cool_roof_membrane", name: "White single-ply cool roof membrane", category: "roofing",
    color: "#f4f6f5", roughness: 0.55, thermalConductivityWPerMK: 0.16, densityKgPerM3: 1200, specificHeatJPerKgK: 1500,
    solarReflectance: 0.82, thermalEmittance: 0.9,
  },
] as const;

type Layer = { readonly materialId: string; readonly thicknessMm: number; readonly function: string };
const ci = (finish: string, finishMm: number): readonly Layer[] => [
  { materialId: finish, thicknessMm: finishMm, function: "finish" },
  { materialId: "project.xps_ci", thicknessMm: Math.round(1.5 * IN * 10) / 10, function: "insulation" },
  { materialId: "project.fluid_air_barrier", thicknessMm: 1, function: "air_barrier" },
  { materialId: "architecture.cmu_concrete", thicknessMm: 194, function: "structure" },
  { materialId: "architecture.gypsum_partition", thicknessMm: 16, function: "finish" },
];

/** Exterior (or top) layer first. Add-on materials and the project's own mix freely. */
const LAYER_SETS: readonly { id: string; name: string; layers: readonly Layer[] }[] = [
  { id: "project.stucco_cmu_ci", name: "White stucco, 1.5 in. XPS ci, 8 in. CMU", layers: ci("project.white_stucco", 22) },
  { id: "project.shellstone_cmu_ci", name: "Shellstone veneer, 1.5 in. XPS ci, 8 in. CMU", layers: ci("project.shellstone_veneer", 50) },
  { id: "project.cypress_cmu_ci", name: "Cypress siding, 1.5 in. XPS ci, 8 in. CMU", layers: ci("project.cypress_siding", 19) },
  {
    id: "project.cool_roof_polyiso", name: "Cool roof, 4 in. polyiso, concrete deck",
    layers: [
      { materialId: "project.cool_roof_membrane", thicknessMm: 1.5, function: "membrane" },
      { materialId: "project.polyiso_roof", thicknessMm: Math.round(4 * IN * 10) / 10, function: "insulation" },
      { materialId: "architecture.concrete_slab", thicknessMm: 150, function: "structure" },
    ],
  },
  {
    id: "project.cement_tile_terrace", name: "Cement tile terrace on mortar bed and slab",
    layers: [
      { materialId: "project.cement_tile", thicknessMm: 16, function: "finish" },
      { materialId: "project.mortar_bed", thicknessMm: 25, function: "substrate" },
      { materialId: "architecture.concrete_slab", thicknessMm: 125, function: "structure" },
    ],
  },
];
const thickness = (id: string) => Math.round((LAYER_SETS.find((s) => s.id === id)?.layers ?? []).reduce((t, l) => t + l.thicknessMm, 0));

// South of the A-1080 parking deck, clear of the campus and of every other witness.
const placed = (xM: number, yM: number) => ({ x: Math.round(305_000 + xM * 1000), y: Math.round(-282_000 + yM * 1000) });
/** Level 1 to Level 2 (12'-0"): the walls stop under the roof, which sits on Level 2. */
const WALL_H = Math.round(144 * IN);

/** Walls on each face of the pavilion, and the assembly each uses. */
const WALLS = [
  { id: "a501-wall-s", from: [0, 0], to: [9, 0], set: "project.stucco_cmu_ci" },
  { id: "a501-wall-e", from: [9, 0], to: [9, 6], set: "project.shellstone_cmu_ci" },
  { id: "a501-wall-n", from: [9, 6], to: [0, 6], set: "project.stucco_cmu_ci" },
  { id: "a501-wall-w", from: [0, 6], to: [0, 0], set: "project.cypress_cmu_ci" },
] as const;

/** The project records, the sample pavilion and its realistic 3D view. */
export function showcaseProjectMaterials(): readonly Command[] {
  const ids: string[] = [];
  const cmds: Command[] = [
    ...MATERIALS.map((entry): Command => ({ type: "save_catalog_entry", entry: { type: "material", ...entry } }) as unknown as Command),
    ...LAYER_SETS.map((s): Command => ({ type: "save_catalog_entry", entry: { type: "material_layer_set", ...s, provenance: CREDIT } }) as unknown as Command),
    { type: "create_group", groupId: GROUP, name: "A-501 Material Sample Pavilion", description: "A sample pavilion built from the model's own materials and assemblies, shown only on A-501.", defaultVisibility: "hide" },
  ];
  for (const w of WALLS) {
    ids.push(w.id);
    cmds.push({
      type: "create_element", elementId: w.id, kind: "wall", levelId: "L1",
      placement: { kind: "line", start: placed(w.from[0], w.from[1]), end: placed(w.to[0], w.to[1]) },
      size: { thicknessMm: thickness(w.set), heightMm: WALL_H },
      values: { "material.layer_set": w.set, mark: "SAMPLE PAVILION" },
    });
  }
  ids.push("a501-roof", "a501-terrace", "a501-pool");
  cmds.push(
    {
      type: "create_element", kind: "architecture.roof", elementId: "a501-roof", levelId: "L2",
      placement: { kind: "area", outline: [placed(-0.6, -0.6), placed(9.6, -0.6), placed(9.6, 6.6), placed(-0.6, 6.6)] },
      size: { thicknessMm: thickness("project.cool_roof_polyiso") },
      values: { "architecture.roof_form": "flat", "material.layer_set": "project.cool_roof_polyiso", mark: "SAMPLE PAVILION" },
    },
    {
      type: "create_element", kind: "slab", elementId: "a501-terrace", levelId: "L1",
      placement: { kind: "area", outline: [placed(9, -3), placed(17, -3), placed(17, 6), placed(9, 6)] },
      size: { thicknessMm: thickness("project.cement_tile_terrace") },
      values: { "material.layer_set": "project.cement_tile_terrace", mark: "SAMPLE TERRACE" },
    },
    {
      type: "create_element", kind: "slab", elementId: "a501-pool", levelId: "L1",
      placement: { kind: "area", outline: [placed(11, -2), placed(16, -2), placed(16, 1), placed(11, 1)] },
      baseOffsetMm: -450,
      size: { thicknessMm: 150 },
      values: { "material.id": "project.pool_plaster", mark: "REFLECTING POOL" },
    },
    { type: "assign_elements_to_group", groupId: GROUP, ids },
    {
      type: "create_3d_view", viewId: VIEW, name: "3D Realistic — A-501 Material Sample Pavilion", projection: "perspective", lookFrom: "south_east", fovDeg: 40,
      // The pavilion, its terrace and the sunken pool: from under the pool's floor to the top of the roof.
      fit: { region: { min: { ...placed(-1, -4), z: -1000 }, max: { ...placed(18, 7), z: 4200 } } },
    },
    {
      type: "set_view_properties", viewId: VIEW,
      props: {
        discipline: "architecture", visualStyle: "realistic", detailLevel: "fine", groupDisplay: { [GROUP]: "show" },
        atmosphere: { lightingPreset: "afternoon", useSolarTime: true, localTimeHours: 16.5, dayOfYear: 172, hdriMode: "golden_hour", hdriAsBackground: true, exposureOffset: 0.1 },
      },
    },    {
      type: "create_view", viewId: PLAN, name: "A-501 Material Sample Pavilion plan", viewType: "floor_plan",
      crop: { min: placed(-2, -4), max: placed(18, 8) },
      props: { level: "Level 1", discipline: "architecture", scale: 192, detailLevel: "fine", groupDisplay: { [GROUP]: "show" } },
    },
  );
  return cmds;
}

const fmt = (n: number, digits: number) => n.toFixed(digits);
/** Continuous insulation's own R (imperial), from the layers marked insulation. */
function insulationR(model: ModelState, set: MaterialLayerSet): number {
  let rSi = 0;
  for (const l of set.layers) {
    const k = l.function === "insulation" ? projectMaterialOf(model.elements, l.materialId)?.thermalConductivityWPerMK : undefined;
    if (k) rSi += l.thicknessMm / 1000 / k;
  }
  return rSi * 5.678263;
}

/** The sheet, its note worked out from the model's own records. */
export function showcaseProjectMaterialsSheet(model: ModelState): readonly Command[] {
  const rows: string[] = [];
  for (const { id } of LAYER_SETS) {
    const set = projectLayerSetOf(model.elements, id);
    if (!set) continue;
    const t = assemblyThermalSummary(set, { elements: model.elements });
    const outer = projectMaterialOf(model.elements, set.layers[0]?.materialId ?? "");
    const ciR = insulationR(model, set);
    const surface = outer?.solarReflectance !== undefined ? `, surface SR ${fmt(outer.solarReflectance, 2)} / TE ${fmt(outer.thermalEmittance ?? 0.9, 2)}` : "";
    const insulation = ciR > 0 ? `, insulation R-${fmt(ciR, 1)}` : "";
    const ratings = t.rImperial === null || t.uValueImperial === null
      ? `R and U unknown (missing conductivity: ${t.missingThermalMaterials.join(", ")})`
      : `R-${fmt(t.rImperial, 1)} overall, U-${fmt(t.uValueImperial, 3)}${insulation}`;
    rows.push(`${set.name} (${id}): ${ratings}${surface}, ${Math.round(t.totalThicknessMm)} mm.`);
  }
  const finishes = MATERIALS.filter((m) => !["insulation", "membrane", "roofing"].includes(m.category)).map((m) => m.name.split(",")[0]).join(", ");
  return [
    {
      type: "create_sheet", sheetId: SHEET, number: "A-501", name: "MATERIALS & ASSEMBLIES", discipline: "architecture",
      group: "Architectural", sortOrder: 501, titleBlock: "ansi_b_mutinybim",
    },
    {
      type: "create_text_note", itemId: "note-a501-project-materials", ownerId: SHEET, at: { x: 19, y: 20 }, width: 165, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "PROJECT MATERIALS AND ENVELOPE ASSEMBLIES", bold: true }] },
        { runs: [{ text: `Saved in this model, not in an add-on: ${finishes}, plus the insulation, membranes and air barrier below. Each has a render look (colour, roughness, pattern at a real tile size) and thermal data (conductivity, density, specific heat; solar reflectance and emittance on exterior finishes).` }] },
        { runs: [{ text: "ASSEMBLIES (EXTERIOR LAYER FIRST). R AND U FROM THE MODEL, ISO 6946 WITH AIR FILMS:", bold: true }] },
        ...rows.map((text) => ({ runs: [{ text }] })),
        { runs: [{ text: "Each wall, the roof and the terrace render with the outer layer of its assembly. The energy model compiles the same layers into EnergyPlus constructions. Compare each figure with the minimums of the energy code the jurisdiction adopted: no code value is built in." }] },
        { runs: [{ text: "From a script: rendering.defineMaterial, rendering.defineLayerSet, rendering.setLayerSet, building.assemblyThermal (requireComplete: true refuses an assembly with a layer that has no thermal data). Material panel: Save to my library keeps a copy with its credit and licence." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-a501-project-materials-3d", sheetId: SHEET, viewId: VIEW, center: { x: 268, y: 130 }, scale: 160, title: "none" },
    { type: "place_viewport", viewportId: "vp-a501-project-materials-plan", sheetId: SHEET, viewId: PLAN, center: { x: 100, y: 200 }, scale: 192 },
  ];
}
