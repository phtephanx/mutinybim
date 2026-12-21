import type { MaterialLayerSet } from "@permitzip/bim-kernel";

/**
 * Starter architectural multi-layer wall, floor, and roof assemblies
 * contributed to `kernel.material_layer_set`.
 *
 * Every layer references a registered `architecture.*` material with real-world
 * thickness (mm) so 3D per-face finishes (outermost -> exterior/top, innermost
 * -> interior/bottom), ISO 6946 thermal R/U-value calculations, 2D section
 * poché, and quantity takeoffs all share one single source of truth.
 */
export const ARCHITECTURE_LAYER_SETS: readonly MaterialLayerSet[] = [
  {
    id: "architecture.ext_wall_cedar_rainscreen",
    name: "Exterior Wall — Cedar Rainscreen + R-20 Mineral Wool + Warm Plaster",
    layers: [
      { materialId: "architecture.cedar_siding", thicknessMm: 22, function: "finish" },
      { materialId: "architecture.batt_insulation", thicknessMm: 140, function: "insulation" },
      { materialId: "architecture.cmu_concrete", thicknessMm: 90, function: "structure" },
      { materialId: "architecture.plaster_warm", thicknessMm: 16, function: "finish" },
    ],
  },
  {
    id: "architecture.ext_wall_stucco_r20",
    name: "Exterior Wall — Smooth White Stucco + R-20 Batt + Gypsum",
    layers: [
      { materialId: "architecture.stucco_white", thicknessMm: 22, function: "finish" },
      { materialId: "architecture.batt_insulation", thicknessMm: 140, function: "insulation" },
      { materialId: "architecture.concrete", thicknessMm: 100, function: "structure" },
      { materialId: "architecture.gypsum_partition", thicknessMm: 16, function: "finish" },
    ],
  },
  {
    id: "architecture.ext_wall_brick_cavity",
    name: "Exterior Wall — Clay Brick Cavity + Mineral Wool + Warm Plaster",
    layers: [
      { materialId: "architecture.brick_red", thicknessMm: 92, function: "finish" },
      { materialId: "architecture.batt_insulation", thicknessMm: 100, function: "insulation" },
      { materialId: "architecture.cmu_concrete", thicknessMm: 190, function: "structure" },
      { materialId: "architecture.plaster_warm", thicknessMm: 16, function: "finish" },
    ],
  },
  {
    id: "architecture.ext_wall_precast_insulated",
    name: "Exterior Wall — Fluted Precast Concrete + Insulation + Gypsum",
    layers: [
      { materialId: "architecture.fluted_precast", thicknessMm: 150, function: "structure" },
      { materialId: "architecture.batt_insulation", thicknessMm: 100, function: "insulation" },
      { materialId: "architecture.gypsum_partition", thicknessMm: 16, function: "finish" },
    ],
  },
  {
    id: "architecture.int_partition_gypsum",
    name: "Interior Partition — Painted Gypsum Both Sides (Acoustic Batt)",
    layers: [
      { materialId: "architecture.gypsum_partition", thicknessMm: 16, function: "finish" },
      { materialId: "architecture.batt_insulation", thicknessMm: 92, function: "insulation" },
      { materialId: "architecture.gypsum_partition", thicknessMm: 16, function: "finish" },
    ],
  },
  {
    id: "architecture.int_partition_oak_feature",
    name: "Interior Feature Partition — White Oak Slat / Warm Plaster",
    layers: [
      { materialId: "architecture.wood_oak", thicknessMm: 20, function: "finish" },
      { materialId: "architecture.batt_insulation", thicknessMm: 92, function: "insulation" },
      { materialId: "architecture.plaster_warm", thicknessMm: 16, function: "finish" },
    ],
  },
  {
    id: "architecture.floor_terrazzo_on_concrete",
    name: "Floor Slab — Honed Terrazzo Topping on Structural Concrete",
    layers: [
      { materialId: "architecture.terrazzo", thicknessMm: 25, function: "finish" },
      { materialId: "architecture.concrete_slab", thicknessMm: 175, function: "structure" },
      { materialId: "architecture.plaster_warm", thicknessMm: 16, function: "finish" },
    ],
  },
  {
    id: "architecture.floor_walnut_on_concrete",
    name: "Floor Slab — American Black Walnut Flooring on Concrete",
    layers: [
      { materialId: "architecture.walnut_wood", thicknessMm: 19, function: "finish" },
      { materialId: "architecture.concrete_slab", thicknessMm: 175, function: "structure" },
      { materialId: "architecture.gypsum_partition", thicknessMm: 16, function: "finish" },
    ],
  },
  {
    id: "architecture.roof_standing_seam_r30",
    name: "Roof Assembly — Standing-Seam Metal + R-30 Insulation + Wood Soffit",
    layers: [
      { materialId: "architecture.standing_seam_metal", thicknessMm: 2, function: "finish" },
      { materialId: "architecture.batt_insulation", thicknessMm: 220, function: "insulation" },
      { materialId: "architecture.concrete_slab", thicknessMm: 120, function: "structure" },
      { materialId: "architecture.wood_oak", thicknessMm: 19, function: "finish" },
    ],
  },
];
