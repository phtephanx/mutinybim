export { linkedIfcKind, summarizeLinkedModels, type LinkedModelSummary } from "./linked-models";
export { SURFACE_FACE_POINT, SURFACE_FACE_ROLES, KERNEL_SURFACE_FACE_ROWS, elementLevel, faceExtent, faceHoldsUp, surfaceFaceKinds, surfaceFaceRow, surfaceFaceRowProblems, type FacePair, type SurfaceFaceRole, type SurfaceFaceRow } from "./faces";
export { highestRoofTopAt, structureAboveAt, surfacesAt, type LinkedSurfaceElement, type LinkedSurfaceSource, type SurfaceAt, type SurfaceOrigin, type SurfaceRole, type StructureAbove, type SurfacesAtResult, type SurfacesTarget } from "./surfaces-at";
export { structureUndersideFlat, wallHeadStations, type WallHeadStation } from "./wall-head-gap";
export {
  extractLinkedOpenings,
  extractLinkedSpaces,
  extractLinkedWalls,
  snapToLinkedWallFace,
  linkedWallAtCut,
  linkedPlanFrame,
  resolveLinkedWallHost,
  type LinkedExtractOptions,
  type LinkedFootprintSource,
  type LinkedOpening,
  type LinkedOpeningExtractOptions,
  type LinkedOpeningKind,
  type LinkedSpace,
  type LinkedWallSegment,
  type LinkedWallSnap,
  type LinkedWallSnapOptions,
} from "./linked-geometry";
export { uncoveredRoofSpans, type RoofUncoveredSpan } from "./roof-junction-plan";
export { legacyFaceLevels, measureVerticalFaceContact, type FaceContactWitness, type VerticalFaceContact } from "./vertical-face-contact";
export { measureRoofJunctionClearance, type RoofJunctionClearance, type RoofJunctionWitness } from "./roof-junction-clearance";
export {
  measureFloorJunctionClearance, measureWallTopSlabClearance, slabCutKinds, slabMaterialProblem,
  type FloorJunctionClearance, type FloorJunctionWitness, type WallTopSlabClearance, type WallTopSlabWitness,
} from "./floor-junction-clearance";
