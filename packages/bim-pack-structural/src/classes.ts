import type { PackClass } from "@permitzip/bim-pack/runtime";

/**
 * The structural classes, moved out of the kernel (round 14). Ids, hints and
 * order unchanged, so every classified record keeps its class and
 * recognition answers as before. They take no element kind away from the
 * kernel's fallback class, so the kernel lists them just after it, where
 * they always sat; `drawsUnder` carries the view category the kernel's own
 * table gave them.
 */
export const STRUCTURAL_CLASSES: readonly PackClass[] = [
  { id: "struct.grid", label: "Grids", discipline: "structure", ifc: { entity: "IfcGrid" }, recognize: { elementKinds: ["grid"] }, drawsUnder: "grids" },
  { id: "struct.column", label: "Columns", discipline: "structure", ifc: { entity: "IfcColumn" }, recognize: { elementKinds: ["column"] }, drawsUnder: "structure" },
  { id: "struct.beam", label: "Beams", discipline: "structure", ifc: { entity: "IfcBeam" }, recognize: { elementKinds: ["beam"] }, drawsUnder: "structure" },
  // The AEC library's row of the same id (Structural's library rows) replaces it with the same content.
  // An imported footing's depth, read from its proven block, comes in as its thickness (`kernel.component`'s `depthField`).
  { id: "struct.footing", label: "Footings", discipline: "structure", ifc: { entity: "IfcFooting", import: { rule: "kernel.component", options: { depthField: "struct.footing_thickness_mm", outlineProperty: "MutinyBIM_Structural.FootingOutline" } } }, recognize: { elementKinds: ["component"], where: [{ path: "category", op: "equals", value: "footing" }] }, drawsUnder: "structure" },
  // Piles are new: they go last, so the rows above keep their order.
  { id: "struct.pile", label: "Piles", discipline: "structure", ifc: { entity: "IfcPile", predefinedType: "NOTDEFINED", typeEntity: "IfcPileType" }, recognize: { elementKinds: ["component"], where: [{ path: "category", op: "equals", value: "pile" }] }, drawsUnder: "structure" },
  { id: "struct.rebar", label: "Straight reinforcing bars", discipline: "structure", ifc: { entity: "IfcReinforcingBar", predefinedType: "NOTDEFINED", typeEntity: "IfcReinforcingBarType" }, recognize: { elementKinds: ["component"], where: [{ path: "category", op: "equals", value: "rebar" }] }, drawsUnder: "structure" },
  // A foundation pedestal or pier stands up from its bottom (a footing's top); a column of the superstructure is `struct.column`. New: last, so the rows above keep their order.
  // A foundation construction type (the row of a Pad, Continuous, Pedestal or Pier schedule): an element type that names this class. It recognizes nothing by itself.
  { id: "struct.foundation_type", label: "Foundation types", discipline: "structure", description: "A construction type for footings, pedestals and piers: its mark, dimensions and reinforcement. One schedule row per type." },
  // Concrete walls: ordinary walls (kind `wall`) that carry a structural class. Explicit only, never recognized, so every architectural wall stays `arch.wall`.
  { id: "struct.wall", label: "Structural concrete walls", discipline: "structure", parent: "arch.wall", ifc: { exportOnly: true, entity: "IfcWall", predefinedType: "USERDEFINED", objectType: "STRUCTURAL_CONCRETE_WALL", typeEntity: "IfcWallType" }, recognize: { elementKinds: ["wall"], where: [{ path: "explicitClassId", op: "equals", value: "struct.wall" }] }, description: "A concrete wall the structural engineer owns: the same wall as an architectural one, with a structural classification, a mark and the engineer's own concrete strength and reinforcement notes." },
  { id: "struct.stem_wall", label: "Concrete stem walls", discipline: "structure", parent: "struct.wall", ifc: { exportOnly: true, entity: "IfcWall", predefinedType: "USERDEFINED", objectType: "STEM_WALL", typeEntity: "IfcWallType" }, recognize: { elementKinds: ["wall"], where: [{ path: "explicitClassId", op: "equals", value: "struct.stem_wall" }] }, description: "A short concrete wall that stands on a continuous footing and carries the wall or floor above it." },
  { id: "struct.pedestal", label: "Foundation pedestals", discipline: "structure", ifc: { entity: "IfcFooting", predefinedType: "USERDEFINED", objectType: "PEDESTAL", typeEntity: "IfcFootingType", import: { rule: "kernel.component", options: { heightField: "struct.pedestal_height_mm", shapeField: "struct.pedestal_shape", boxValue: "rectangular", cylinderValue: "round" } } }, recognize: { elementKinds: ["component"], where: [{ path: "category", op: "equals", value: "pedestal" }] }, drawsUnder: "structure" },
];
