/** Writer defaults are shared with the artifact receipt, so it describes coordinates actually written. */
export const GLB_COORDINATES = { unit: "m", upAxis: "y" } as const;
export const OBJ_COORDINATES = { unit: "m", upAxis: "y" } as const;
export const STL_COORDINATES = { unit: "mm", upAxis: "z" } as const;

export const UNIT_SCALE_FROM_MM = {
  mm: 1,
  m: 0.001,
  in: 1 / 25.4,
  ft: 1 / 304.8,
} as const;
