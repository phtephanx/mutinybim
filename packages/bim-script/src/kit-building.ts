import { moistAirInputKJPerKg } from "./moist-air-input";
import { sectionalDoorCommands, sprinkleredDecision, type SprinkleredSpec } from "@permitzip/bim-pack-architecture";
import { readSprinklered } from "./sprinklered";
export type { SprinklerEvidenceState, SprinkleredReport, SprinkleredSpec } from "@permitzip/bim-pack-architecture";
import { asRoof, encodeRailingPath, INSULATION_THICKNESS, TRIM_PROFILE_SHAPES, trimProfileSection, type TrimProfileShape, RAFTER_INSULATION_KIND, RAILING_PATH_KEY, RAILING_PATH_MAX_POINTS, railingPathClosed, railingPathForDrawing, railingPlacementEnd, SWEEP_SECTION_MAX_LENGTH } from "@permitzip/bim-pack-architecture";
import { isReadonlyArray, componentBaseMm, outlineCcw, readSlabEdgeThickenings, PARAM_TEXT_DEFAULT_MAX, SWEEP_PATH_MAX_POINTS, SWEEP_SECTION_MAX_CORNERS, signedPolygonArea, memberSectionOutline, elementPlacementOf, isBuildingStoryLevel, measuredPlanRings, polygonAreaAndCentroid, roundBore, storedComponentHeightMm, toBinding, withLineBase, withLineTop, type LineBase, type LinePlacement, type LineTop, withMovedLineEnd } from "@permitzip/bim-kernel";
import { storeyWallFacePartCopy } from "./storey-wall-face-part-copy";
import { buttFooting as buttFootingImpl, unbuttFooting as unbuttFootingImpl, type ButtFootingResult, type ButtFootingSpec, type UnbuttFootingResult, type UnbuttFootingSpec } from "./kit-footing-butt";
import { assignFoundationType as assignFoundationTypeImpl, duplicateFoundationType as duplicateFoundationTypeImpl, foundationType as foundationTypeImpl, previewFoundationTypes as previewFoundationTypesImpl, renameFoundationType as renameFoundationTypeImpl, type FoundationTypeSpec } from "./kit-foundation-types";
import { alignWall as alignWallImpl, type AlignWallSpec, stemWall as stemWallImpl, stemWallRun as stemWallRunImpl, setWallSupport as setWallSupportImpl, wallSupport as wallSupportImpl, type SetWallSupportSpec, type StemWallRunSpec, type StemWallSpec } from "./kit-stem-walls";
import { joinFootings as joinFootingsImpl, type JoinFootingsResult, type JoinFootingsSpec } from "./kit-footing-join";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import {
  BOUNDING_ELEMENT_POINT,
  quantityValues,
  ELEMENT_BOUNDARY_CONDITION_KEY,
  ELEMENT_TYPES_FEATURE,
  ELEMENTS_CREATE_LONG_VALUES_FEATURE,
  ELEMENTS_CREATE_POLYLINE_FEATURE,
  HOST_VOID_POINT,
  LOCKABLE_CATEGORIES,
  MATERIAL_ID_KEY,
  MATERIAL_LAYER_SET_KEY,
  OPENING_CUT_KEYS,
  OPENING_SHAPE_KEY,
  OPENING_SILL_KEY,
  hollowRectangleSection,
  hostVoidsOf,
  openingCutOf,
  openingSillMm,
  PARTS_PACK_VALUES_FEATURE,
  SPACES_PARAMETER_RATES_FEATURE,
  TILE_2FT_MM,
  TILE_4FT_MM,
  addTotals,
  allMaterials,
  asElementId,
  assemblyMissingLayerWords,
  assemblyThermalSummary,
  readMaterialLayerSet,
  bagFromTotals,
  builtinPartType,
  canonicalJson,
  builtinPartTypes,
  supersededBuiltinPartTypes,
  ceilingGrid,
  ceilingGridCellCenter,
  compareAssetBases,
  generateAssetBasis,
  connectionTypeOf,
  elementTypeSize,
  elementTypeValue,
  elementValueSource,
  elementsOfKind,
  executeCommand,
  extractModelAnalyticalBoundaries,
  extractSpaceAnalyticalBoundaries,
  floorRoomCoverage,
  nativeLevelCoverage,
  type NativeLevelCoverage,
  type NativeLevelCoverageRequest,
  isCoreElement,
  isLockableCategory,
  fineLengthText,
  lengthText,
  loadPointQuantities,
  loadTemplates as readLoadTemplates,
  loadValueOf,
  layerSetIn,
  layerSetOf,
  layerToleranceMm,
  MATERIAL_EXTERIOR_SIDE_KEY,
  materialIn,
  projectMaterials,
  modelSpaceLocator,
  nearestLockableCategory,
  nearestWallFace,
  snapToLinkedWallFace,
  type LinkedWallSegment,
  organizationOf,
  isOrganized,
  laterPhaseWork,
  laterPhaseWorkWarning,
  phaseStatusAt,
  parseThermalTextValue,
  planLevelSync,
  positionOnNewLevel,
  previewGroupAssignment,
  previewWallGapRepair,
  querySurfaceElevation,
  round,
  resolveLoadTemplate,
  reviewNativeSubsystem,
  reviewNativeSubsystemAssembly,
  type NativeSubsystemAssembly,
  type NativeSubsystemAssemblyReceipt,
  siteBarometricPressurePa,
  siteElevationMm,
  siteOf,
  siteCrsWouldChange,
  SITE_ID,
  sha256HexOf,
  starterConnectionType,
  starterElementType,
  surfacesAt,
  unitSystemOf,
  wallFaceFrame,
  wallFaceSideToward,
  wallStationOf,
  ZERO_TOTALS,
  type AnalyticalSurface,
  type AssemblyThermalSummary,
  type AssetDesignBasis,
  type Ceiling,
  type CeilingGrid,
  type Command,
  type FloorRoomCoverage,
  type GroupAssignmentReview,
  type LevelSyncPlan,
  type LoadAnchor,
  type LoadService,
  type LoadTemplateItem,
  type LockableCategory,
  type ModelState,
  type PhaseStatus,
  type MaterialLayerSet,
  type NativeSubsystemReceipt,
  type NativeSubsystemRecipe,
  type ParsedThermalValue,
  type PartHost,
  type PinnedSpaceUse,
  type QuantityBag,
  type SiteCrs,
  type SiteLinearUnit,
  type SurfaceSample,
  type ReflexVertex,
  type SiteClimateRef,
  type SiteDesignCondition,
  type SiteLocation,
  type SpaceAnalyticalBoundaries,
  type SurfacesAtResult,
  type SyncStorey,
  type VerticalVoidLink,
  type Wall,
  type WallGapRepairPreview,
} from "@permitzip/bim-kernel";
import { activePackSet } from "@permitzip/bim-kernel/packs";
import {
  DOOR_OPERATION_KEY, DOOR_POCKET_KEY, POCKET_OPERATIONS, newCasedOpeningValues, GLAZED_LEAF_KEY, GLAZING_DIVIDERS_KEY,
  encodeGlazingDividers, readGlazingDividers, resolveDoorOperation, type GlazingDividers,
} from "@permitzip/bim-pack-architecture";
import { STRUCT_STEM_WALL_CLASS, STRUCT_WALL_CLASS, WALL_FC_KEY, WALL_MARK_KEY, WALL_MATERIAL_ID, WALL_REINF_NOTES_KEY, type SupportStatus, N_PER_KIP, straightBarMat, type RebarMatSpec, FOOTING_OUTLINE_KEY, outlineProblem, outlineText, BLOCKOUTS_KEY, blockoutsProblem, doubleTeeOfWidth, encodeBlockouts, isPrecastSection, memberSectionById, parseBlockouts, parseHssDesignation, precastSectionOf, SECTION_DEFINITION_KEY, sectionDefinitionText, sectionProblem, statedSectionNamed, STRUCTURAL_MATERIAL, type Blockout, type MemberSection, type PrecastSection, type WideFlangeDefinition } from "@permitzip/bim-pack-structural";
import { pinSpaceUse, pinnedUseForCommand } from "@permitzip/bim-calc";
import { resolveSurfaceThermalAssembly } from "@permitzip/bim-pack-thermal";
import { emergencyModeOnEnable } from "@permitzip/bim-pack-electrical";
import { spaceUseCatalog, spaceUseRateTargets } from "@permitzip/bim-library";
import { convert, measure, measureIn, qty, to as qtyIn, unitAllowed, type Measure, type UnitCode, type UnitFor } from "@permitzip/bim-units";
import { placeAssetMembers } from "./asset-basis-placement";
import { ScriptRunError, type ScriptContext } from "./context";
import { chunkElementIds, editElementValues } from "./output";
import { reviewSpaceRegionEditCarry, spaceRegionEditBasis, type SpaceRegionEditBasis, type SpaceRegionEditCarry } from "./kit-space-edit-carry";
export type { SpaceRegionEditBasis, SpaceRegionEditCarry } from "./kit-space-edit-carry";
import { readCampusDisciplineHandoff } from "./kit-campus-disciplines";
import { copyToLevels } from "./kit-level-copy";
import { thermalShellFromLink } from "./kit-thermal-shell";
export type { ThermalShellDrop, ThermalShellFromLinkSpec, ThermalShellLinkedInput, ThermalShellOpening, ThermalShellOpeningInput, ThermalShellResult, ThermalShellSpace, ThermalShellSpaceInput, ThermalShellSummary, ThermalShellWall, ThermalShellWallInput } from "./kit-thermal-shell";
export type { CampusDisciplineHandoff, CampusDisciplineHandoffResult, CampusMemberCheck, CampusZoneCheck } from "./kit-campus-disciplines";
import { readCampusFootprints, scaffoldCampus } from "./kit-campus";
export type { CampusFootprint, CampusFootprintReview, CampusScaffold, CampusFootprintReviewResult, CampusScaffoldResult } from "./kit-campus";
import { existingLevel, levelOf } from "./levels";
import { passageBottleneckEvidence } from "./passage-evidence";
import { foundationAnchors } from "./kit-foundation-anchors";
import { materialFlow } from "./kit-material-flow";
import { pathOfTravel } from "./kit-path-of-travel";
import { compareMaterialFlowAlternatives } from "./kit-material-flow-alternatives";
export type { CopyTargetSpec, CopyToLevelsResult, CopyToLevelsSpec, LevelCopyResult } from "./kit-level-copy";
export type { MaterialFlowAlternativesSpec, MaterialFlowAlternativesReview } from "./kit-material-flow-alternatives";
import { ScriptReadError, sliceHoldsAll } from "./slice";
import { zoneCeilingAssembly, type ZoneCeilingAssemblyReport, type ZoneCeilingAssemblySpec } from "./zone-ceiling-assembly";
import { compareWallAlternatives, type WallAlternativesResult, type WallAlternativesSpec } from "./wall-alternatives";
import { previewSpaceDelete, type SpaceDeletePreview } from "./space-delete-preview";
export type { SpaceImpact } from "./space-impact";
export type { SpaceDeleteEffect, SpaceDeleteIdList, SpaceDeletePreview, SpaceDeleteReference, SpaceDeleteRelationship } from "./space-delete-preview";
import { previewSpaceRejoin, type SpaceRejoinReview, type SpaceRejoinSnapshot, type SpaceRejoinSpec } from "./space-rejoin-review";
import { hasSliceFeature, mayBeScriptContext, onCompleteWorking, onUneditedInput, onWorking, onWorkingIfAny, reportKeys, sliceOf } from "./working";
import { partTypeRef } from "./part-type-ref";
import { readRoomAssembly, type RoomAssemblyReport, type RoomAssemblySpec } from "./room-assembly";
export type { RoomAssemblyFinish, RoomAssemblyLayer, RoomAssemblyLayers, RoomAssemblyOrigin, RoomAssemblyReport, RoomAssemblySpec, RoomAssemblySurface, RoomAssemblyUnavailable, RoomAssemblyValue } from "./room-assembly";
import { prepareHostedFinish, type HostedFinishSpec, type HostedFinishResult } from "./hosted-finish";
export type { HostedFinishReceipt, HostedFinishResult, HostedFinishSpec } from "./hosted-finish";
import { placeValueRefusal } from "./place-values";

export type { WallAlternativeBase, WallAlternativeCheck, WallAlternativeDraft, WallAlternativeEvidence, WallAlternativeRow, WallAlternativesResult, WallAlternativesSpec } from "./wall-alternatives";
export type { NativeSubsystemRecipe, NativeSubsystemReceipt } from "@permitzip/bim-kernel";
export type { GlazingDividers } from "@permitzip/bim-pack-architecture";

export type { PassageBottleneckEvidence, PassageBottleneckSpec, PassageSection, PassageSectionEvidence } from "./passage-evidence";

/**
 * `building` and `equipment`: the kit's helpers for the building and what
 * sits in it. Each builds one of the kernel's own commands and sends it
 * through `ctx.edit`, so the kernel (and the model's add-ons) decide it and
 * every refusal is the kernel's sentence. Kinds are the registry's ids
 * ("wall", "door", "slab"); nothing here names a trade.
 */

type CreateElements = Extract<Command, { type: "create_elements" }>;
type CreateHosted = Extract<Command, { type: "create_hosted" }>;
type CreateSpace = Extract<Command, { type: "create_space" }>;
type EditSpace = Extract<Command, { type: "edit_space" }>;
type RedrawSpacesInRegion = Extract<Command, { type: "redraw_spaces_in_region" }>;
type CreateElement = Extract<Command, { type: "create_element" }>;
type PlacePart = Extract<Command, { type: "place_part" }>;
type SetPartType = Extract<Command, { type: "set_part_type" }>;
type CreateLevel = Extract<Command, { type: "create_level" }>;
type SpaceInWalls = Extract<Command, { type: "place_space_in_walls" }>;
type CreateCeiling = Extract<Command, { type: "create_ceiling" }>;
type ElementSize = NonNullable<CreateElements["size"]>;
type Values = NonNullable<CreateElements["values"]>;

/** A plan point, as lengths. */
export interface FloorOpeningSpec {
  readonly floor: string;
  readonly center: PlanPoint;
  readonly diameter?: Measure;
  readonly width?: Measure;
  readonly depth?: Measure;
}
const FLOOR_CUT_KEYS = knownOptionKeys<FloorOpeningSpec>({ floor: true, center: true, diameter: true, width: true, depth: true });

/**
 * A slab's (or ceiling's, room's, any area element's) plan area, read with its
 * holes. A slab keeps its holes in `placement.holes`, not beside `outline`, so
 * summing `outline` alone counts every stairwell and shaft as floor.
 */
export interface PlanAreaRead {
  readonly elementId: string;
  readonly kind: string;
  /** Outline corners in plan, mm. */
  readonly outline: readonly { readonly x: number; readonly y: number }[];
  /** Each hole's corners in plan, mm (stairwells, shafts, floor openings). Empty when it has none. */
  readonly holes: readonly (readonly { readonly x: number; readonly y: number }[])[];
  /** The outline's area, holes and all. */
  readonly grossArea: Measure;
  /** The area the holes take out. */
  readonly holesArea: Measure;
  /** Net plan area. On a slope the surface area differs. */
  readonly netArea: Measure;
}

export interface PlanPoint {
  readonly x: Measure;
  readonly y: Measure;
}

/** `building.slabEdge`: a turned-down or thickened edge on a slab. */
export interface SlabEdgeSpec {
  /** Names it on the slab (letters, digits, `_ . -`, at most 40). Saying a name the slab already has changes that one. Default: a fresh id. */
  readonly id?: string;
  /** The first outline edge it follows, counted from 0 as the outline was drawn (edge i runs from outline point i to the next). Not needed when changing a thickening that exists. */
  readonly edge?: number;
  /** How many contiguous edges from `edge`; default 1. A run mitres at each corner it turns, convex or reflex. */
  readonly edges?: number;
  /** How far it reaches in from the slab's edge. */
  readonly width: Measure;
  /** How far it hangs below the slab's underside. */
  readonly depth: Measure;
  /** `rectangular` (default) or `tapered`: narrowing to `bottomWidth` at its bottom. */
  readonly profile?: "rectangular" | "tapered";
  readonly bottomWidth?: Measure;
}
const SLAB_EDGE_KEYS = knownOptionKeys<SlabEdgeSpec>({ id: true, edge: true, edges: true, width: true, depth: true, profile: true, bottomWidth: true });

/** `building.slabEdges`: one slab's outline edges and the turned-down edges on it. */
export interface SlabEdgesRead {
  readonly slabId: string;
  /** The outline's edges as stored: edge i runs from `from` to `to`. */
  readonly edges: readonly { readonly edge: number; readonly from: { readonly x: number; readonly y: number }; readonly to: { readonly x: number; readonly y: number }; readonly length: Measure }[];
  readonly thickenings: readonly {
    readonly id: string;
    readonly profile: "rectangular" | "tapered";
    readonly width: Measure;
    readonly depth: Measure;
    readonly bottomWidth?: Measure;
    /** `bound`: it draws and is measured. `unresolved`: its edge is gone from the outline. `invalid`: it no longer fits (too wide now, or it overlaps another). */
    readonly state: "bound" | "unresolved" | "invalid";
    readonly reason?: string;
    /** Outline edges it follows now, as stored (bound only). */
    readonly edges: readonly number[];
    /** Its concrete below the slab's underside (bound only; 0 otherwise). */
    readonly volume: Measure;
  }[];
  /** The slab's own volume: plan area (holes out) × thickness. Never includes a turned-down edge. */
  readonly slabVolume: Measure;
  /** The turned-down edges' concrete alone, a share of the element's `qto.volume` (`qto.volume_edge_thickening`). */
  readonly thickeningVolume: Measure;
  /** Slab plus turned-down edges, the element's `qto.volume`; the two never overlap, so nothing is counted twice. */
  readonly totalVolume: Measure;
}

export type { NativeLevelCoverageRequest, NativeLevelCoverageSelection, NativeLevelCoverage, NativeLevelCoverageRow } from "@permitzip/bim-kernel";
export interface SavedLevelCoverageSpec extends NativeLevelCoverageRequest {
  readonly expected?: { readonly modelId: string; readonly revision: number };
}
export type SavedLevelCoverage = NativeLevelCoverage & { readonly snapshot: { readonly modelId: string; readonly revision: number } };

function mm(m: Measure, what: string): number {
  if (m.kind !== "length") throw new Error(`${what} is a length; the value given is a ${m.kind}.`);
  return Math.round(measureIn(m, "mm") * 1000) / 1000;
}

function ksi(m: Measure, what: string): number {
  if (m.kind !== "stress") throw new Error(`${what} is a stress; the value given is a ${m.kind}.`);
  const v = measureIn(m, "ksi");
  if (!(Number.isFinite(v) && v > 0)) throw new Error(`${what} must be a finite number greater than zero.`);
  return Math.round(v * 1000) / 1000;
}

function planMm(p: PlanPoint, what: string): { x: number; y: number } {
  return { x: mm(p.x, `${what} x`), y: mm(p.y, `${what} y`) };
}

/** Convert hole corners once at the script boundary. The kernel checks the rings. */
function planHoles(holes: readonly (readonly PlanPoint[])[] | undefined, label: string) {
  return holes === undefined ? {} : {
    holes: holes.map((ring, i) => ring.map((p, j) => planMm(p, `${label} ${i + 1} corner ${j + 1}`))),
  };
}

/**
 * A wide flange the catalogue has no row for, given with its own published dimensions wherever a kit function takes a
 * section name: `building.column`, `building.beam` and `building.setSection`. The member is drawn, tagged, scheduled,
 * weighed and exported from these numbers as it would be from a catalogue row.
 */
export interface WideFlangeSpec {
  /** Its designation as the drawing or table writes it. Not one the catalogue has: those are given by name alone. */
  readonly name: string;
  readonly depth: Measure;
  readonly flangeWidth: Measure;
  readonly webThickness: Measure;
  readonly flangeThickness: Measure;
  /** Published weight per length (`units.of("line_load", 40, "plf")`). A table in kg/m: multiply by 9.80665 for N/m. */
  readonly weight: Measure;
  /** Published area (`units.of("area", …, "in2")`). Without it the takeoff's steel volume is the drawn plates', without fillets. */
  readonly area?: Measure;
  /** Published strong-axis moment of inertia (`units.of("second_moment_of_area", …, "in4")`). Without it no deflection is worked out. */
  readonly ix?: Measure;
  /** Published strong-axis elastic section modulus (`units.of("section_modulus", …, "in3")`). */
  readonly sx?: Measure;
  /** Where the numbers were read: the handbook with its edition and page, or the drawing. */
  readonly source: string;
}

const WIDE_FLANGE_OPTIONS = knownOptionKeys<WideFlangeSpec>({
  name: true, depth: true, flangeWidth: true, webThickness: true, flangeThickness: true, weight: true, area: true, ix: true, sx: true, source: true,
});

/** A section given with its own dimensions, checked, and the text stored beside its name; refused in words. */
function ownWideFlange(ctx: ScriptContext, fn: string, spec: WideFlangeSpec): { readonly section: MemberSection; readonly definition: string } {
  assertKnownOptions(spec, WIDE_FLANGE_OPTIONS, `${fn} section`);
  if (typeof spec.name !== "string" || typeof spec.source !== "string") throw new ScriptRunError(`building.${fn}: a section given with its own dimensions needs its name and its source in words.`);
  const read = <K extends "length" | "line_load" | "area" | "second_moment_of_area" | "section_modulus">(key: keyof WideFlangeSpec, kind: K, unit: UnitFor<K>, example: string) => {
    const m = spec[key];
    if (m === undefined || typeof m === "string") throw new ScriptRunError(`building.${fn}: "${spec.name}" is missing its ${key}. Give the published value (${example}).`);
    if (m.kind !== kind) throw new ScriptRunError(`building.${fn}: "${spec.name}"'s ${key} is a ${kind.replace(/_/g, " ")} (${example}); the value given is a ${m.kind}.`);
    return qty(kind, measureIn(m, unit), unit);
  };
  const def: WideFlangeDefinition = {
    name: spec.name,
    depth: read("depth", "length", "mm", "units.in(…)"),
    flangeWidth: read("flangeWidth", "length", "mm", "units.in(…)"),
    webThickness: read("webThickness", "length", "mm", "units.in(…)"),
    flangeThickness: read("flangeThickness", "length", "mm", "units.in(…)"),
    weight: read("weight", "line_load", "N/m", 'units.of("line_load", …, "plf")'),
    ...(spec.area === undefined ? {} : { area: read("area", "area", "mm2", 'units.of("area", …, "in2")') }),
    ...(spec.ix === undefined ? {} : { ix: read("ix", "second_moment_of_area", "mm4", 'units.of("second_moment_of_area", …, "in4")') }),
    ...(spec.sx === undefined ? {} : { sx: read("sx", "section_modulus", "mm3", 'units.of("section_modulus", …, "in3")') }),
    source: spec.source,
  };
  const stored = sectionDefinitionText(def, onWorkingIfAny(ctx, unitSystemOf));
  if ("problem" in stored) throw new ScriptRunError(`building.${fn}: ${stored.problem}.`);
  const section = statedSectionNamed(spec.name, stored.text);
  if (!section) throw new ScriptRunError(`building.${fn}: "${spec.name}"'s dimensions can't be stored as a section.`);
  return { section, definition: stored.text };
}

/** The section a member's `section` gives: a catalogue row by name, or a wide flange with its own dimensions; refused in words that list the families when neither catalogue has the name. */
function memberSection(ctx: ScriptContext, section: string | WideFlangeSpec, member: "beam" | "column", spec: { readonly width?: Measure; readonly depth?: Measure; readonly outline?: unknown; readonly classId?: string; readonly values?: Readonly<Record<string, unknown>> }): { readonly section: MemberSection; readonly definition?: string } {
  if (spec.values?.[SECTION_DEFINITION_KEY] !== undefined) throw new ScriptRunError(`building.${member}: give a section's own dimensions as section, an object with its name, so they can be checked.`);
  if (typeof section === "object" && section !== null) {
    const own = ownWideFlange(ctx, member, section);
    if (spec.width !== undefined || spec.depth !== undefined || spec.outline !== undefined) throw new ScriptRunError(`building.${member}: ${own.section.id}'s own dimensions set its shape; leave width, depth and outline out.`);
    if (spec.classId !== undefined && spec.classId !== `struct.${member}_steel`) throw new ScriptRunError(`building.${member}: ${own.section.id} is a steel wide flange and needs class struct.${member}_steel.`);
    return own;
  }
  const problem = typeof section === "string" ? sectionProblem(section, member) : `the section must be a designation such as "W16X26" or "12DT30", or a wide flange with its own dimensions`;
  const found = problem === null ? memberSectionById(section) : null;
  if (!found) throw new ScriptRunError(`building.${member}: ${problem ?? `"${section}" isn't in the Structural catalogue.`}`);
  return { section: found };
}

/** The rectangle stored for a precast member, or a steel one given with its own dimensions: its overall section, for readers that only know width × depth. */
function sectionBox(given: { readonly section: MemberSection; readonly definition?: string } | null): { readonly width: Measure; readonly depth: Measure } | null {
  if (!given) return null;
  const sec = given.section;
  const width = isPrecastSection(sec) ? sec.width : given.definition !== undefined ? sec.flangeWidth : null;
  return width === null ? null : { width: measure("length", qtyIn(width, "mm"), "mm"), depth: measure("length", qtyIn(sec.depth, "mm"), "mm") };
}

/**
 * Avoid storing a second, contradictory section for readers of the member's
 * dimensions. A double tee's `width` is its flange width (cut down or cast
 * wider, the stems where they are): the sized tee is returned, or the width
 * is refused in words.
 */
function checkPrecastSize(ctx: ScriptContext, section: MemberSection | null, spec: { readonly width?: Measure; readonly depth?: Measure; readonly classId?: string }): PrecastSection | null {
  if (!isPrecastSection(section)) return null;
  const expected = `struct.${section.member}_precast`;
  if (spec.classId !== undefined && spec.classId !== expected) throw new ScriptRunError(`building.${section.member}: ${section.id} needs class ${expected}.`);
  let sized: PrecastSection = section;
  if (section.family === "double_tee" && spec.width !== undefined) {
    const tee = doubleTeeOfWidth(section, mm(spec.width, "Flange width"), onWorkingIfAny(ctx, unitSystemOf));
    if (typeof tee === "string") throw new ScriptRunError(`building.beam: ${tee}`);
    sized = tee;
  }
  for (const key of ["width", "depth"] as const) {
    const input = spec[key];
    if (input !== undefined && mm(input, key) !== mm(measure("length", qtyIn(sized[key], "mm"), "mm"), key)) {
      throw new ScriptRunError(`building.${section.member}: ${section.id} sets its own ${key}. Omit ${key} or use the catalogue dimension.`);
    }
  }
  return sized;
}

/**
 * A blockout in a precast beam: a rectangular cut down through its whole
 * section from one side face, `along` the member from its start to the
 * blockout's centre, `length` along it and `depth` in from that side's
 * outermost face (a double tee's flange edge). `side` is the member's left
 * or right looking from its start to its end.
 */
export interface BeamBlockout {
  readonly along: Measure;
  readonly side: "left" | "right";
  readonly length: Measure;
  readonly depth: Measure;
}

const BLOCKOUT_KEYS = new Set(["along", "side", "length", "depth"]);

/** Script blockouts as stored ones (mm), refusing a misspelt or missing key in words. */
function blockoutsMm(fn: string, list: readonly BeamBlockout[]): Blockout[] {
  if (!isReadonlyArray(list)) throw new ScriptRunError(`${fn}: give blockouts as a list of { along, side, length, depth }.`);
  return list.map((b, i) => {
    if (!b || typeof b !== "object") throw new ScriptRunError(`${fn}: blockout ${i + 1} must be { along, side, length, depth }.`);
    const unknown = Object.keys(b).filter((k) => !BLOCKOUT_KEYS.has(k));
    if (unknown.length > 0) throw new ScriptRunError(`${fn}: blockout ${i + 1} has no option ${unknown.map((k) => `"${k}"`).join(", ")}. Use along, side, length and depth.`);
    if (b.side !== "left" && b.side !== "right") throw new ScriptRunError(`${fn}: blockout ${i + 1}'s side must be "left" or "right" (looking from the beam's start to its end).`);
    for (const key of ["along", "length", "depth"] as const) if (b[key] === undefined) throw new ScriptRunError(`${fn}: blockout ${i + 1} needs ${key}.`);
    return { alongMm: mm(b.along, `Blockout ${i + 1} along`), side: b.side, lengthMm: mm(b.length, `Blockout ${i + 1} length`), depthMm: mm(b.depth, `Blockout ${i + 1} depth`) };
  });
}

/** The blockouts as stored text for a precast beam of section `sec` and plan length `lengthMm`, or a refusal in words. */
function encodedBlockouts(ctx: ScriptContext, fn: string, sec: PrecastSection | null, lengthMm: number, list: readonly BeamBlockout[], name: string): string {
  const mmList = blockoutsMm(fn, list);
  if (!sec || sec.member !== "beam") throw new ScriptRunError(`${fn}: only a precast beam takes blockouts. Give it a precast section such as "12DT34", "IT32/20" or "SP72/8".`);
  const problem = blockoutsProblem(sec, lengthMm, mmList, onWorkingIfAny(ctx, unitSystemOf), name);
  if (problem) throw new ScriptRunError(`${fn}: ${problem}`);
  return encodeBlockouts(mmList);
}

/** A precast beam by id with its section and plan length, or a refusal in words. */
function precastBeam(ctx: ScriptContext, fn: string, beamId: string) {
  const el = ctx.model.get(beamId);
  if (el.kind !== "beam" || el.classId !== "struct.beam_precast") throw new ScriptRunError(`${fn}: ${beamId} isn't a precast beam (class struct.beam_precast).`);
  if (memberSectionOutline(el)) throw new ScriptRunError(`${fn}: ${beamId} has its own section outline. Only a catalogue precast beam takes blockouts.`);
  const sec = onWorking(ctx, fn, ({ elements }) => precastSectionOf(elements, el));
  const name = typeof el.values?.["mark"] === "string" && el.values["mark"].trim() ? el.values["mark"].trim() : beamId;
  return { el, sec, lengthMm: Math.hypot(el.end.x - el.start.x, el.end.y - el.start.y), name };
}

/** A floor's slope as the kernel stores it (`rise` per unit run toward `directionDeg`), or an error in words. A zero pitch is a flat floor. */
function floorSlope(slope: { readonly directionDeg: number; readonly pitch: number }): { readonly directionDeg: number; readonly rise: number } | undefined {
  const { directionDeg, pitch } = slope;
  if (typeof directionDeg !== "number" || !Number.isFinite(directionDeg)) throw new Error("A floor slope needs directionDeg: the direction it rises toward, in degrees counter-clockwise from east (90 rises toward north).");
  if (typeof pitch !== "number" || !Number.isFinite(pitch)) throw new Error("A floor slope needs pitch: its rise over run (0.05 is a 5% ramp).");
  if (pitch < 0) throw new Error(`A floor slope's pitch is how much it rises toward directionDeg, so it can't be negative (${pitch}); turn the direction around (${(((directionDeg + 180) % 360) + 360) % 360}°) instead.`);
  if (pitch > 1) throw new Error(`A floor rising ${Math.round(pitch * 1000) / 10}% is steeper than 45° (pitch 1); a pitch is rise over run, so a 5% ramp is 0.05.`);
  return pitch === 0 ? undefined : { directionDeg, rise: pitch };
}

function sizeMm(size: { readonly thickness?: Measure; readonly height?: Measure; readonly width?: Measure; readonly depth?: Measure } | undefined): ElementSize | undefined {
  if (!size) return undefined;
  const out: { thicknessMm?: number; heightMm?: number; widthMm?: number; depthMm?: number } = {};
  if (size.thickness) out.thicknessMm = mm(size.thickness, "Thickness");
  if (size.height) out.heightMm = mm(size.height, "Height");
  if (size.width) out.widthMm = mm(size.width, "Width");
  if (size.depth) out.depthMm = mm(size.depth, "Depth");
  return Object.keys(out).length > 0 ? out : undefined;
}

/** A chain of elements the kernel drew: `<prefix>-1`, `<prefix>-2`, … one per leg. */
export interface ChainHandle {
  readonly prefix: string;
  /** The n-th element of the chain (from 1). */
  element(n: number): string;
  readonly command: CreateElements;
}

/** A surface a wall's top runs to, as a script says it. */
export type TopSurface = "structure above" | "ceiling" | "roof";

/**
 * Where a wall's top is: up to a level (and an offset above it, negative
 * below), or to a surface over it (the underside of the slab above, a
 * ceiling, a roof, sloped with it), optionally offset. Its height then
 * follows it.
 */
export type WallTop = { readonly level: string; readonly offset?: Measure } | TopSurface | { readonly to: TopSurface; readonly elementId?: string; readonly offset?: Measure };

/** Where a wall's base is: on its level raised by an offset, or on the top of the slab under it ("slab below"), optionally offset. */
export type WallBase = { readonly offset: Measure } | "slab below" | { readonly to: "slab below"; readonly offset?: Measure };

export interface ChainSpec {
  readonly level: string;
  readonly points: readonly PlanPoint[];
  /** Back to the first point (a closed outline: four walls of a room, a slab's edge). */
  readonly closed?: boolean;
  /** A type the model or the firm library has (its id); absent: the kind's default type. */
  readonly typeId?: string;
  readonly thickness?: Measure;
  /** A fixed height. Leave it out with `top` or `topLevel`. */
  readonly height?: Measure;
  /** Walls: where the top runs to (a level, the structure above, a ceiling, a roof). Absent: `topLevel`, else `height`. */
  readonly top?: WallTop;
  /** Walls: where the base stands. Absent: on `level`. */
  readonly base?: WallBase;
  /** The level the top runs up to (its id), the same as `top: { level }`: the height follows that level and the base level when either moves. Not with `height`. */
  readonly topLevel?: string;
  /** With `topLevel`: how far above (negative: below) that level the top stops. */
  readonly topOffset?: Measure;
  /** Optional registered material id (from `building.materials()`), stored as `values["material.id"]`. */
  readonly material?: string;
  /** A class the kind can take, such as `struct.wall` for a structural concrete wall; absent: recognized from the kind and values (an architectural wall). */
  readonly classId?: string;
  readonly values?: Values;
  readonly label?: string;
  /** Ids start with this: `<id>-1`, `<id>-2`…, each at most 200 characters whole, so leave room for the last `-<n>`; absent: a fresh id from the run's seed. */
  readonly id?: string;
}

const SURFACE_TO = { "structure above": "structure", ceiling: "ceiling", roof: "roof" } as const;
type SurfaceBindingFields = NonNullable<CreateElements["topSurface"]>;

const TOP_WORDS = `"structure above", "ceiling", "roof", { level, offset } or { to, elementId, offset }`;
const BASE_WORDS = `{ offset }, "slab below" or { to: "slab below", offset }`;
const TOP_LEVEL_KEYS = new Set(["level", "offset"]);
const TOP_SURFACE_KEYS = new Set(["to", "elementId", "offset"]);
const BASE_OFFSET_KEYS = new Set(["offset"]);
const BASE_SURFACE_KEYS = new Set(["to", "offset"]);

const said = (v: unknown): string => (typeof v === "string" ? `"${v}"` : JSON.stringify(v) ?? String(v));
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** An optional offset as mm; refused in words when it isn't a length. */
function offsetMmOf(given: unknown, what: string): number | undefined {
  if (given === undefined) return undefined;
  if (!isRecord(given) || typeof given.kind !== "string" || typeof given.value !== "number") throw new ScriptRunError(`${what} is a length (units.in(-2), units.mm(150)); ${said(given)} isn't one.`);
  return mm(given as unknown as Measure, what);
}

function surfaceTo(given: unknown): SurfaceBindingFields["to"] | null {
  return typeof given === "string" && Object.hasOwn(SURFACE_TO, given) ? SURFACE_TO[given as TopSurface] : null;
}

function onlyKeys(spec: Record<string, unknown>, allowed: ReadonlySet<string>, what: string, words: string): void {
  const extra = Object.keys(spec).filter((k) => !allowed.has(k));
  if (extra.length > 0) throw new ScriptRunError(`${what} takes ${[...allowed].join(", ")}; ${extra.map((k) => `"${k}"`).join(", ")} isn't one of them. ${what} is ${words}.`);
}

/** A wall's top (`WallTop`) as the kernel's fields: a level and its offset, or a surface. Refused in words when it is neither. */
function topFields(ctx: ScriptContext, top: WallTop): { readonly topLevelId: string; readonly topOffsetMm?: number } | { readonly topSurface: SurfaceBindingFields } {
  if (typeof top === "string") {
    const to = surfaceTo(top);
    if (!to) throw new ScriptRunError(`A wall's top is ${TOP_WORDS}; ${said(top)} isn't one.`);
    return { topSurface: { to } };
  }
  if (!isRecord(top)) throw new ScriptRunError(`A wall's top is ${TOP_WORDS}; ${said(top)} isn't one.`);
  if ("level" in top) {
    onlyKeys(top, TOP_LEVEL_KEYS, "A top up to a level", TOP_WORDS);
    if (typeof top.level !== "string" || top.level.trim() === "") throw new ScriptRunError(`A top up to a level names the level (its id or its name); ${said(top.level)} isn't one.`);
    const offsetMm = offsetMmOf(top.offset, "A top offset");
    return { topLevelId: levelOf(ctx, top.level, "The top level"), ...(offsetMm !== undefined ? { topOffsetMm: offsetMm } : {}) };
  }
  if ("to" in top) {
    onlyKeys(top, TOP_SURFACE_KEYS, "A top on a surface", TOP_WORDS);
    const to = surfaceTo(top.to);
    if (!to) throw new ScriptRunError(`A wall's top runs to "structure above", "ceiling" or "roof"; ${said(top.to)} isn't one.`);
    if (top.elementId !== undefined && (typeof top.elementId !== "string" || top.elementId === "")) throw new ScriptRunError(`A top's elementId is the id of one slab, ceiling or roof; ${said(top.elementId)} isn't one.`);
    const offsetMm = offsetMmOf(top.offset, "A top offset");
    return { topSurface: { to, ...(top.elementId ? { elementId: top.elementId } : {}), ...(offsetMm !== undefined ? { offsetMm } : {}) } };
  }
  throw new ScriptRunError(`A wall's top is ${TOP_WORDS}; ${said(top)} isn't one.`);
}

/** A wall's base (`WallBase`) as the kernel's fields: an offset above its level, or the slab below. Refused in words when it is neither. */
function baseFields(base: WallBase): { readonly baseOffsetMm: number } | { readonly baseSurface: SurfaceBindingFields } {
  if (base === "slab below") return { baseSurface: { to: "floor" } };
  if (!isRecord(base)) throw new ScriptRunError(`A wall's base is ${BASE_WORDS}; ${said(base)} isn't one.`);
  if ("to" in base) {
    onlyKeys(base, BASE_SURFACE_KEYS, "A base on the slab below", BASE_WORDS);
    if (base.to !== "slab below") throw new ScriptRunError(`A wall's base stands on "slab below"; ${said(base.to)} isn't one. For a base above its level give { offset }.`);
    const offsetMm = offsetMmOf(base.offset, "A base offset");
    return { baseSurface: { to: "floor", ...(offsetMm !== undefined ? { offsetMm } : {}) } };
  }
  if ("offset" in base) {
    onlyKeys(base, BASE_OFFSET_KEYS, "A base above its level", BASE_WORDS);
    const offsetMm = offsetMmOf(base.offset, "A base offset");
    if (offsetMm === undefined) throw new ScriptRunError(`A base above its level gives its offset (units.mm(0) for on the level); none was given.`);
    return { baseOffsetMm: offsetMm };
  }
  throw new ScriptRunError(`A wall's base is ${BASE_WORDS}; ${said(base)} isn't one.`);
}

/** A chain's top and base as the kernel's command fields. */
function boundsOf(ctx: ScriptContext, spec: ChainSpec): Pick<CreateElements, "topLevelId" | "topOffsetMm" | "topSurface" | "baseSurface" | "baseOffsetMm"> {
  const top = spec.top ?? (spec.topLevel ? { level: spec.topLevel, ...(spec.topOffset ? { offset: spec.topOffset } : {}) } : undefined);
  return { ...(top !== undefined ? topFields(ctx, top) : {}), ...(spec.base !== undefined ? baseFields(spec.base) : {}) };
}

/**
 * Each named wall's line placement, read from the script's working model and
 * checked before anything is staged: an id that isn't there or isn't a wall,
 * and a wall that isn't a straight line on a level, are refused in words.
 */
function wallLines(ctx: ScriptContext, helper: string, wallIds: string | readonly string[]): readonly { readonly id: string; readonly line: LinePlacement }[] {
  const ids = [...new Set(typeof wallIds === "string" ? [wallIds] : [...wallIds])];
  if (ids.length === 0) throw new ScriptRunError(`${helper} needs at least one wall id.`);
  return onWorking(ctx, helper, (model) =>
    ids.map((id) => {
      if (typeof id !== "string" || id === "") throw new ScriptRunError(`${helper} takes wall ids; ${said(id)} isn't one.`);
      const el = model.elements[id];
      if (!el) throw new ScriptRunError(`"${id}" isn't in the script's model. Check the id, and include "wall" in reads.kinds.`);
      if (el.kind !== "wall") {
        const kind = el.kind.replace(/[._]/g, " ");
        throw new ScriptRunError(`"${id}" is ${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind}, not a wall; ${helper} changes walls only.`);
      }
      // Its placement as the flat fields have it (an older peer's move included), so nothing but the top or base changes.
      const view = elementPlacementOf(model.elements, el);
      if (view && view.placement.kind !== "line") throw new ScriptRunError(`"${id}" is drawn along a ${view.placement.kind === "path" ? "curved path" : view.placement.kind}, not a straight line; ${helper} changes straight walls only.`);
      if (!view?.levelKnown || view.placement.kind !== "line") throw new ScriptRunError(`"${id}" has no level the script can read to measure its top and base from. Bring levels into the script (reads.levels), or move the wall onto a level first.`);
      return { id, line: view.placement };
    }),
  );
}

function chain(ctx: ScriptContext, kind: string, spec: ChainSpec): ChainHandle {
  if (spec.topOffset && !spec.topLevel) throw new Error("A top offset needs the level the top runs up to; give topLevel too.");
  if (spec.top !== undefined && spec.topLevel !== undefined) throw new Error("Give a wall either top or topLevel, not both.");
  if ((spec.top !== undefined || spec.topLevel !== undefined) && spec.height !== undefined) throw new Error("Give a wall either a height or a top, not both.");
  const size = sizeMm({ thickness: spec.thickness, height: spec.height });
  const mergedValues = spec.material || spec.values ? { ...(spec.values ?? {}), ...(spec.material ? { [MATERIAL_ID_KEY]: spec.material } : {}) } : undefined;
  const command: CreateElements = {
    type: "create_elements",
    idPrefix: spec.id ?? ctx.id(kind),
    levelId: levelOf(ctx, spec.level),
    kind,
    points: spec.points.map((p, i) => planMm(p, `Point ${i + 1}`)),
    ...(spec.closed ? { closed: true } : {}),
    ...(spec.typeId ? { typeId: spec.typeId } : {}),
    ...(spec.classId ? { classId: spec.classId } : {}),
    ...(size ? { size } : {}),
    ...boundsOf(ctx, spec),
    ...(mergedValues ? { values: mergedValues } : {}),
    ...(spec.label ? { label: spec.label } : {}),
  };
  ctx.edit(command);
  return { prefix: command.idPrefix, element: (n) => `${command.idPrefix}-${n}`, command };
}

/** One wall from `from` to `to`, its top and base as `building.walls` takes them. */
export interface WallSpec extends Omit<ChainSpec, "points" | "closed"> {
  readonly from: PlanPoint;
  readonly to: PlanPoint;
}

/**
 * One structural concrete wall (`struct.wall`) or stem wall (`struct.stem_wall`) drawn by its two ends, the same wall as
 * `building.wall` with a structural class and the values the engineer types. Standing it on a footing is
 * `building.stemWall` (placed over the footing) or `building.setWallSupport` (records one afterward).
 */
export interface StructuralWallSpec extends Omit<WallSpec, "classId"> {
  /** `wall` (default): a structural concrete wall. `stem`: a concrete stem wall. */
  readonly kind?: "wall" | "stem";
  readonly mark?: string;
  /** The engineer's concrete strength, a stress such as units.of("stress", 4000, "psi"). Stored as given; nothing is checked against it. */
  readonly fc?: Measure;
  /** The engineer's own reinforcement note, as typed. Never filled in for you. */
  readonly reinforcementNotes?: string;
}

/** IFC4 door operation enums plus friendly lowercase aliases accepted by `building.door`. */
export type DoorOperation =
  | "SINGLE_SWING_LEFT"
  | "SINGLE_SWING_RIGHT"
  | "DOUBLE_DOOR_SINGLE_SWING"
  | "DOUBLE_SWING_LEFT"
  | "DOUBLE_SWING_RIGHT"
  | "DOUBLE_DOOR_DOUBLE_SWING"
  | "SLIDING_TO_LEFT"
  | "SLIDING_TO_RIGHT"
  | "DOUBLE_DOOR_SLIDING"
  | "FOLDING_TO_LEFT"
  | "FOLDING_TO_RIGHT"
  | "DOUBLE_DOOR_FOLDING"
  | "REVOLVING"
  | "ROLLINGUP"
  | "SWING_FIXED_LEFT"
  | "SWING_FIXED_RIGHT"
  | "USERDEFINED"
  | "NOTDEFINED"
  | "single_left"
  | "single_right"
  | "double"
  | "double_swing"
  | "double_acting_left"
  | "double_acting_right"
  | "double_acting_pair"
  | "sliding_left"
  | "sliding_right"
  | "sliding_double"
  | "folding_left"
  | "folding_right"
  | "folding_double"
  | "bifold_left"
  | "bifold_right"
  | "bifold_double"
  | "overhead"
  | "rolling"
  | "revolving"
  | "swing_fixed_left"
  | "swing_fixed_right";

export type DoorSwing = "inward" | "outward" | "INWARD" | "OUTWARD";
export type DoorHanding = "LH" | "RH" | "LHR" | "RHR";

/** IFC4 window partitioning enums plus friendly lowercase aliases accepted by `building.window`. */
export type WindowPartitioning =
  | "SINGLE_PANEL"
  | "DOUBLE_PANEL_VERTICAL"
  | "DOUBLE_PANEL_HORIZONTAL"
  | "TRIPLE_PANEL_VERTICAL"
  | "TRIPLE_PANEL_HORIZONTAL"
  | "TRIPLE_PANEL_BOTTOM"
  | "TRIPLE_PANEL_TOP"
  | "TRIPLE_PANEL_LEFT"
  | "TRIPLE_PANEL_RIGHT"
  | "USERDEFINED"
  | "NOTDEFINED"
  | "single"
  | "double_vertical"
  | "double_hung"
  | "double_horizontal"
  | "triple_vertical"
  | "triple_horizontal"
  | "triple_bottom"
  | "triple_top"
  | "triple_left"
  | "triple_right";

const DOOR_OPERATION_MAP: Readonly<Record<string, string>> = {
  SINGLE_SWING_LEFT: "SINGLE_SWING_LEFT",
  SINGLE_SWING_RIGHT: "SINGLE_SWING_RIGHT",
  DOUBLE_DOOR_SINGLE_SWING: "DOUBLE_DOOR_SINGLE_SWING",
  DOUBLE_SWING_LEFT: "DOUBLE_SWING_LEFT",
  DOUBLE_SWING_RIGHT: "DOUBLE_SWING_RIGHT",
  DOUBLE_DOOR_DOUBLE_SWING: "DOUBLE_DOOR_DOUBLE_SWING",
  SLIDING_TO_LEFT: "SLIDING_TO_LEFT",
  SLIDING_TO_RIGHT: "SLIDING_TO_RIGHT",
  DOUBLE_DOOR_SLIDING: "DOUBLE_DOOR_SLIDING",
  FOLDING_TO_LEFT: "FOLDING_TO_LEFT",
  FOLDING_TO_RIGHT: "FOLDING_TO_RIGHT",
  DOUBLE_DOOR_FOLDING: "DOUBLE_DOOR_FOLDING",
  REVOLVING: "REVOLVING",
  ROLLINGUP: "ROLLINGUP",
  SWING_FIXED_LEFT: "SWING_FIXED_LEFT",
  SWING_FIXED_RIGHT: "SWING_FIXED_RIGHT",
  USERDEFINED: "USERDEFINED",
  NOTDEFINED: "NOTDEFINED",
  single_left: "SINGLE_SWING_LEFT",
  single_right: "SINGLE_SWING_RIGHT",
  double: "DOUBLE_DOOR_SINGLE_SWING",
  double_swing: "DOUBLE_DOOR_SINGLE_SWING",
  double_acting_left: "DOUBLE_SWING_LEFT",
  double_acting_right: "DOUBLE_SWING_RIGHT",
  double_acting_pair: "DOUBLE_DOOR_DOUBLE_SWING",
  sliding_left: "SLIDING_TO_LEFT",
  sliding_right: "SLIDING_TO_RIGHT",
  sliding_double: "DOUBLE_DOOR_SLIDING",
  folding_left: "FOLDING_TO_LEFT",
  folding_right: "FOLDING_TO_RIGHT",
  folding_double: "DOUBLE_DOOR_FOLDING",
  bifold_left: "FOLDING_TO_LEFT",
  bifold_right: "FOLDING_TO_RIGHT",
  bifold_double: "DOUBLE_DOOR_FOLDING",
  overhead: "ROLLINGUP",
  rolling: "ROLLINGUP",
  revolving: "REVOLVING",
  swing_fixed_left: "SWING_FIXED_LEFT",
  swing_fixed_right: "SWING_FIXED_RIGHT",
};

const WINDOW_PARTITIONING_MAP: Readonly<Record<string, string>> = {
  SINGLE_PANEL: "SINGLE_PANEL",
  DOUBLE_PANEL_VERTICAL: "DOUBLE_PANEL_VERTICAL",
  DOUBLE_PANEL_HORIZONTAL: "DOUBLE_PANEL_HORIZONTAL",
  TRIPLE_PANEL_VERTICAL: "TRIPLE_PANEL_VERTICAL",
  TRIPLE_PANEL_HORIZONTAL: "TRIPLE_PANEL_HORIZONTAL",
  TRIPLE_PANEL_BOTTOM: "TRIPLE_PANEL_BOTTOM",
  TRIPLE_PANEL_TOP: "TRIPLE_PANEL_TOP",
  TRIPLE_PANEL_LEFT: "TRIPLE_PANEL_LEFT",
  TRIPLE_PANEL_RIGHT: "TRIPLE_PANEL_RIGHT",
  USERDEFINED: "USERDEFINED",
  NOTDEFINED: "NOTDEFINED",
  single: "SINGLE_PANEL",
  double_vertical: "DOUBLE_PANEL_VERTICAL",
  double_hung: "DOUBLE_PANEL_HORIZONTAL",
  double_horizontal: "DOUBLE_PANEL_HORIZONTAL",
  triple_vertical: "TRIPLE_PANEL_VERTICAL",
  triple_horizontal: "TRIPLE_PANEL_HORIZONTAL",
  triple_bottom: "TRIPLE_PANEL_BOTTOM",
  triple_top: "TRIPLE_PANEL_TOP",
  triple_left: "TRIPLE_PANEL_LEFT",
  triple_right: "TRIPLE_PANEL_RIGHT",
};

const HANDED_DOOR_FLIP: Readonly<Record<string, string>> = {
  SINGLE_SWING_LEFT: "SINGLE_SWING_RIGHT",
  SINGLE_SWING_RIGHT: "SINGLE_SWING_LEFT",
  DOUBLE_SWING_LEFT: "DOUBLE_SWING_RIGHT",
  DOUBLE_SWING_RIGHT: "DOUBLE_SWING_LEFT",
  SWING_FIXED_LEFT: "SWING_FIXED_RIGHT",
  SWING_FIXED_RIGHT: "SWING_FIXED_LEFT",
  SLIDING_TO_LEFT: "SLIDING_TO_RIGHT",
  SLIDING_TO_RIGHT: "SLIDING_TO_LEFT",
  FOLDING_TO_LEFT: "FOLDING_TO_RIGHT",
  FOLDING_TO_RIGHT: "FOLDING_TO_LEFT",
};

function normalizeDoorOperation(op: string): string {
  const mapped = DOOR_OPERATION_MAP[op] ?? DOOR_OPERATION_MAP[op.toUpperCase()] ?? DOOR_OPERATION_MAP[op.toLowerCase()];
  if (!mapped) throw new Error(`Unknown door operation "${op}". Use an IFC4 operation (e.g. SINGLE_SWING_LEFT, SINGLE_SWING_RIGHT, DOUBLE_DOOR_SINGLE_SWING, DOUBLE_SWING_LEFT, SLIDING_TO_LEFT, DOUBLE_DOOR_SLIDING, FOLDING_TO_LEFT, DOUBLE_DOOR_FOLDING, ROLLINGUP, REVOLVING, SWING_FIXED_LEFT) or alias (single_left, single_right, double, sliding_left, overhead, revolving).`);
  return mapped;
}

function normalizeWindowPartitioning(part: string): string {
  const mapped = WINDOW_PARTITIONING_MAP[part] ?? WINDOW_PARTITIONING_MAP[part.toUpperCase()] ?? WINDOW_PARTITIONING_MAP[part.toLowerCase()];
  if (!mapped) throw new Error(`Unknown window partitioning "${part}". Use SINGLE_PANEL, DOUBLE_PANEL_VERTICAL, DOUBLE_PANEL_HORIZONTAL, TRIPLE_PANEL_VERTICAL, etc. (or aliases single, double_vertical, double_hung, triple_vertical).`);
  return mapped;
}

export interface OpeningSpec {
  /** The wall it sits in. */
  readonly wall: string;
  /** Distance along the wall from its start to the opening's centre. */
  readonly along: Measure;
  readonly width?: Measure;
  readonly height?: Measure;
  /** How high its bottom sits above the floor of its wall (a window's sill); the kernel refuses one that puts the head above the wall. */
  readonly sill?: Measure;
  /** Which face it opens to: 1 or -1 (the wall's left or right, looking from its start). */
  readonly side?: 1 | -1;
  readonly typeId?: string;
  readonly mark?: string;
  /** Optional registered material id (from `building.materials()`), stored as `values["material.id"]`. */
  readonly material?: string;
  /** Optional frame depth across the host wall (`architecture.frame_depth`); defaults to host wall thickness. */
  readonly frameDepth?: Measure;
  /** Whether the opening is in the exterior envelope (`architecture.is_external`). */
  readonly external?: boolean;
  /**
   * How far the hole it cuts in the wall reaches past it on each side: toward the wall's start and end, below its
   * bottom and above its head (a frame or fitting gap around a leaf). The door or window keeps its own size; omit for
   * a hole its own size.
   */
  readonly hole?: OpeningHoleReach;
  readonly values?: Values;
  readonly id?: string;
}

/** How far a hole reaches past the door or window in it, on each side. Each is 0 or more; an omitted side is 0. */
export interface OpeningHoleReach {
  readonly start?: Measure;
  readonly end?: Measure;
  readonly below?: Measure;
  readonly above?: Measure;
}

/** The hole a door, window or opening cuts, and how far it reaches past it, mm. */
export interface OpeningHole {
  /** Its reach past the opening on each side (0 where none is set). */
  readonly reach: { readonly start: number; readonly end: number; readonly below: number; readonly above: number };
  /** The opening's own size. */
  readonly width: number;
  readonly height: number;
  /** The hole: along the wall from its start, and above the wall's base. */
  readonly from: number;
  readonly to: number;
  readonly bottom: number;
  readonly top: number;
}

const HOLE_SIDES = ["start", "end", "below", "above"] as const;
const HOLE_OPTIONS = knownOptionKeys<OpeningHoleReach>({ start: true, end: true, below: true, above: true });

/** The values that give a hole this reach; a side not given is cleared when `clear` is set, else left out. */
function holeValues(ctx: ScriptContext, reach: OpeningHoleReach, clear = false): Record<string, number | null> {
  assertKnownOptions(reach, HOLE_OPTIONS, "hole");
  const out: Record<string, number | null> = {};
  for (const side of HOLE_SIDES) {
    const v = reach[side];
    if (v === undefined) {
      if (clear) out[OPENING_CUT_KEYS[side]] = null;
      continue;
    }
    const n = mm(v, `The hole's reach ${side === "start" ? "toward the wall's start" : side === "end" ? "toward the wall's end" : side}`);
    if (!(n >= 0)) throw new Error(`The hole's reach must be 0 or more on each side. The ${side} reach is ${fineLengthText(n, onWorkingIfAny(ctx, unitSystemOf))}.`);
    out[OPENING_CUT_KEYS[side]] = n > 0 ? n : null;
  }
  return out;
}

export interface DoorSpec extends OpeningSpec {
  /** A framed glass pane in a single swing leaf. Omit to use the door type, false for a solid leaf. */
  readonly glazedLeaf?: boolean;
  /** Opaque bars across a glazed leaf. Positions are fractions of the clear opening from the bottom and wall-start edges. */
  readonly glazingDividers?: GlazingDividers;
  /** Door operation type (IFC4 enum or alias, e.g. `"SINGLE_SWING_RIGHT"`, `"DOUBLE_DOOR_SINGLE_SWING"`, `"SLIDING_TO_LEFT"`, `"ROLLINGUP"`, `"REVOLVING"`, `"SWING_FIXED_LEFT"`, or `"double"`, `"overhead"`). */
  readonly operation?: DoorOperation;
  /** Convenience hinge side (`"left"` or `"right"`): picks `SINGLE_SWING_LEFT` / `SINGLE_SWING_RIGHT` when `operation` is omitted, or swaps left/right on a handed operation. */
  readonly hinge?: "left" | "right";
  /** Swing direction (`"inward"` → side `1` / wall left face, `"outward"` → side `-1` / wall right face); explicit `side` wins if both are given. */
  readonly swing?: DoorSwing;
  /** Standard US hardware handing (`"LH"`, `"RH"`, `"LHR"`, `"RHR"`): sets `architecture.door_handing` and defaults hinge + swing side when `operation` / `side` are omitted. */
  readonly handing?: DoorHanding;
  /** Optional fire-protection rating (e.g. `"20 min"`, `"45 min"`, `"90 min"`), stored as `arch.fire_rating`; a door schedule shows it as the `fire_rating` column. */
  readonly fireRating?: string;
  /** A pocket door: the leaf slides into the wall (`architecture.door_pocket`). Slides left unless `operation` or `hinge: "right"` says otherwise; only sliding operations take it. */
  readonly pocket?: boolean;
}

/** A generic sectional overhead door type and its fixed planning clearances. */
export interface SectionalDoorSpec extends OpeningSpec {
  /** Optional new type record id when `typeId` is not an existing sectional-door type. */
  readonly newTypeId?: string;
  /** 12 or 15 inch nominal track radius. */
  readonly trackRadiusIn: 12 | 15;
  readonly liftType: "standard" | "high_lift";
  /** High-lift doors only: how far the vertical track continues above the head before it curves. */
  readonly highLift?: Measure;
  readonly sections?: number;
  readonly operator?: "trolley" | "jackshaft";
  readonly operatorSide?: "left" | "right";
}

export interface WindowSpec extends OpeningSpec {
  /** Window sash/panel partitioning (IFC4 enum or alias, e.g. `"DOUBLE_PANEL_HORIZONTAL"`, `"TRIPLE_PANEL_VERTICAL"`, or `"double_hung"`, `"double_vertical"`). */
  readonly partitioning?: WindowPartitioning;
}

/** A value key that names a sill but isn't `opening.sill_mm`, the one sill the hole, 3D, energy and daylight read. */
const NOT_THE_SILL_KEY = /(^|[._])sill_height(_mm)?$/i;

/** Refuse a sill given under a key no reader takes: the opening would stand at its type's sill or 900 mm instead. */
function refuseOtherSillKeys(values: Values | undefined): void {
  for (const key of Object.keys(values ?? {})) {
    if (NOT_THE_SILL_KEY.test(key)) {
      throw new Error(`No reader of a sill takes "${key}": the opening would stand at its type's sill, else 900 mm. Give \`sill\` instead (stored as "${OPENING_SILL_KEY}"), or change it later with building.setOpeningSill.`);
    }
  }
}

function opening(ctx: ScriptContext, openingType: string, spec: OpeningSpec, extraValues?: Values, resolvedSide?: 1 | -1): string {
  const command = openingCommand(ctx, openingType, spec, extraValues, resolvedSide);
  ctx.edit(command);
  return command.elementId;
}

function openingCommand(ctx: ScriptContext, openingType: string, spec: OpeningSpec, extraValues?: Values, resolvedSide?: 1 | -1): CreateHosted {
  refuseOtherSillKeys(spec.values);
  const size = sizeMm({ width: spec.width, height: spec.height });
  const merged: Record<string, string | number | boolean> = {
    ...(spec.values ?? {}),
    ...(extraValues ?? {}),
    ...(spec.sill ? { [OPENING_SILL_KEY]: mm(spec.sill, "Sill height") } : {}),
    ...(spec.material ? { [MATERIAL_ID_KEY]: spec.material } : {}),
    ...(spec.frameDepth ? { "architecture.frame_depth": mm(spec.frameDepth, "Frame depth") } : {}),
    ...(spec.external !== undefined ? { "architecture.is_external": spec.external } : {}),
  };
  if (spec.hole) for (const [k, v] of Object.entries(holeValues(ctx, spec.hole))) if (v !== null) merged[k] = v;
  const side = resolvedSide ?? spec.side ?? 1;
  return {
    type: "create_hosted",
    elementId: spec.id ?? ctx.id(openingType),
    kind: "opening",
    openingType,
    hostId: spec.wall,
    s: mm(spec.along, "Distance along the wall"),
    side,
    ...(spec.typeId ? { typeId: spec.typeId } : {}),
    ...(spec.mark ? { mark: spec.mark } : {}),
    ...(Object.keys(merged).length > 0 ? { values: merged } : {}),
    ...(size ? { size } : {}),
  };
}

function isGlazedSwing(glazed: unknown, operation: unknown): boolean {
  const op = typeof operation === "string" ? operation.trim().toUpperCase() : "";
  return glazed === true && (!op || op === "SINGLE_SWING_LEFT" || op === "SINGLE_SWING_RIGHT");
}

function requireGlazedSwing(glazed: unknown, operation: unknown): void {
  if (!isGlazedSwing(glazed, operation)) {
    throw new Error("Use glazingDividers on a left or right single swing door with glazedLeaf set to true.");
  }
}

function checkInheritedDividers(value: unknown, width: number, height: number): void {
  if (value !== undefined && !readGlazingDividers(value, width, height)) {
    throw new Error("The type's dividers do not fit this door. Set new positions or use {} for a single pane.");
  }
}

function glazedDoor(ctx: ScriptContext, doorId: string) {
  const door = ctx.model.get(doorId);
  if (door.kind !== "opening" || door.openingType !== "door") throw new Error(`${doorId} is not a door.`);
  return onWorking(ctx, "building.glazingDividers", ({ elements }) => {
    requireGlazedSwing(elementTypeValue(elements, door, GLAZED_LEAF_KEY), resolveDoorOperation(door, elements));
    return { width: door.width, height: door.height, source: elementValueSource(elements, door, GLAZING_DIVIDERS_KEY) };
  });
}

function resolveDoorSpecValues(ctx: ScriptContext, spec: DoorSpec): { readonly values: Values; readonly side: 1 | -1 } {
  const extra: Record<string, string | number | boolean> = {};
  let op = spec.operation ? normalizeDoorOperation(spec.operation) : spec.pocket ? "SLIDING_TO_LEFT" : undefined;
  if (spec.hinge) {
    if (!op) op = spec.hinge === "right" ? "SINGLE_SWING_RIGHT" : "SINGLE_SWING_LEFT";
    else if (spec.hinge === "right" && op.endsWith("_LEFT") && HANDED_DOOR_FLIP[op]) op = HANDED_DOOR_FLIP[op];
    else if (spec.hinge === "left" && op.endsWith("_RIGHT") && HANDED_DOOR_FLIP[op]) op = HANDED_DOOR_FLIP[op];
  }
  const handing = spec.handing ? spec.handing.toUpperCase() as DoorHanding : undefined;
  if (handing) {
    extra["architecture.door_handing"] = handing;
    if (!op) op = handing === "RH" || handing === "RHR" ? "SINGLE_SWING_RIGHT" : "SINGLE_SWING_LEFT";
  }
  if (spec.pocket) {
    if (!op || !POCKET_OPERATIONS.includes(op)) throw new Error(`A pocket door slides into its wall; ${op} doesn't slide. Use operation "sliding_left", "sliding_right" or "sliding_double", or leave it out.`);
  }
  if (spec.pocket !== undefined) extra[DOOR_POCKET_KEY] = spec.pocket;
  if (op) extra[DOOR_OPERATION_KEY] = op;
  if (spec.glazedLeaf !== undefined && op && op !== "SINGLE_SWING_LEFT" && op !== "SINGLE_SWING_RIGHT") {
    throw new Error("Use glazedLeaf on a left or right single swing door, or omit it for other operations.");
  }
  if (spec.glazedLeaf !== undefined) extra[GLAZED_LEAF_KEY] = spec.glazedLeaf;
  if (spec.values?.[GLAZING_DIVIDERS_KEY] !== undefined) throw new Error("Set glazingDividers directly on the door so its panes can be checked.");
  if (spec.glazingDividers !== undefined || spec.typeId !== undefined) {
    // Match create_hosted's size precedence before staging the single door edit.
    const type = onWorking(ctx, "building.door", ({ elements }) => {
      if (!spec.typeId) return null;
      const saved = elements[spec.typeId];
      return saved?.kind === "element_type" ? { values: saved.values, size: elementTypeSize(saved) } : starterElementType(spec.typeId);
    });
    const effective = (key: string) => extra[key] ?? spec.values?.[key] ?? type?.values?.[key];
    const glazed = effective(GLAZED_LEAF_KEY);
    const operation = effective(DOOR_OPERATION_KEY);
    const inherited = type?.values?.[GLAZING_DIVIDERS_KEY];
    if (spec.glazingDividers !== undefined || (inherited !== undefined && isGlazedSwing(glazed, operation))) {
      requireGlazedSwing(glazed, operation);
      const width = spec.width ? mm(spec.width, "Width") : type?.size?.widthMm;
      const height = spec.height ? mm(spec.height, "Height") : type?.size?.heightMm ?? 2134;
      if (width === undefined) throw new Error("Give the door's width or use a sized door type.");
      if (spec.glazingDividers === undefined) checkInheritedDividers(inherited, width, height);
      else extra[GLAZING_DIVIDERS_KEY] = encodeGlazingDividers(spec.glazingDividers, width, height, onWorking(ctx, "building.door", unitSystemOf));
    }
  }
  const swingUpper = spec.swing ? spec.swing.toUpperCase() : undefined;
  if (swingUpper === "INWARD" || swingUpper === "OUTWARD") extra["architecture.door_swing"] = swingUpper;
  if (spec.fireRating !== undefined) extra["arch.fire_rating"] = spec.fireRating;

  // Explicit `side` wins over `swing` and `handing`.
  const side: 1 | -1 =
    spec.side ??
    (swingUpper === "OUTWARD" ? -1 : swingUpper === "INWARD" ? 1 : handing === "LHR" || handing === "RHR" ? -1 : 1);
  if (spec.side !== undefined && (swingUpper !== undefined || handing !== undefined)) {
    extra["host.side"] = spec.side;
  }
  return { values: extra, side };
}

/** Space use: either a catalog id/name (`"office_space"`, `"conference_meeting"`) or an explicit pinned space use. */
export type SpaceUseInput = string | PinnedSpaceUse;

export interface SpaceUseSummary {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly occupantsPer1000Ft2?: number;
  /** ASHRAE 90.1 lighting power density (W/ft²) from the active space-use catalog, when defined. */
  readonly lpdWPerFt2?: number;
  /** Thermal plug / equipment load density (W/ft²) from the active space-use catalog, when defined. */
  readonly plugLoadWPerFt2?: number;
  /** Outdoor air per person (Rp), cfm per person, when the use has one. */
  readonly outdoorAirCfmPerPerson?: number;
  /** Outdoor air per floor area (Ra), cfm per ft², when the use has one. */
  readonly outdoorAirCfmPerFt2?: number;
  /** Required exhaust, cfm per ft² of floor, when the use has one. */
  readonly exhaustCfmPerFt2?: number;
  /** The most of a supply airstream shared with other rooms that may be air from this use (0: none), with its reason and clause. */
  readonly recirculation?: { readonly maxSupplyFraction: number; readonly why: string; readonly cite: string };
  /** The clause its ventilation rates come from, as a determination cites it: "IMC 2021 Table 403.3.1.1 (Education: Art classroom) (not verified)". */
  readonly ventilationCite?: string;
  /** What the row says about itself (per-fixture exhaust, hood sizing), when it says anything. */
  readonly note?: string;
}

export interface SpaceSpec {
  readonly level: string;
  readonly number: string;
  readonly name: string;
  /** Its outline on plan; absent: the kernel finds the room the walls enclose at `origin`. */
  readonly outline?: readonly PlanPoint[];
  readonly ceilingHeight?: Measure;
  readonly occupants?: number;
  /** Built-in/pack space-use id (`"office_space"`, `"conference_meeting"`, …) or explicit `PinnedSpaceUse`. */
  readonly use?: SpaceUseInput;
  readonly id?: string;
}

export interface SpaceRegionRedraw {
  readonly levelId: string;
  readonly region: { readonly min: PlanPoint; readonly max: PlanPoint };
  readonly keepSpaceIds: readonly string[];
  readonly spaces: readonly { readonly spaceId: string; readonly outline: readonly PlanPoint[] }[];
  /** Stage a native edit in the current preview only. Default: report without edits. */
  readonly stage?: boolean;
}

export type SpaceRegionReview =
  | { readonly state: "refused"; readonly reason: string; readonly elementIds: readonly string[] }
  | { readonly state: "reviewed" | "staged"; readonly baseRevision: number; readonly changedIds: readonly string[]; readonly keptIds: readonly string[] };

/** Generate placements for one drawn space without redesigning its shape. */
export interface SpaceRegionLayout {
  readonly levelId: string;
  readonly region: SpaceRegionRedraw["region"];
  readonly moveSpaceId: string;
  readonly keepSpaceIds: readonly string[];
  /** Carry reviewer-selected changes to saved kept rooms into the next layout. */
  readonly carry?: SpaceRegionEditCarry;
  /** Copy the selection from a prior report to stage one option for approval. */
  readonly stage?: { readonly id: string; readonly inputDigest: string };
}

export interface SpaceRegionLayoutOption {
  readonly id: string;
  readonly min: PlanPoint;
  readonly max: PlanPoint;
}

export type SpaceRegionLayoutReport =
  | { readonly state: "refused"; readonly reason: string; readonly elementIds: readonly string[] }
  | { readonly state: "reviewed" | "staged"; readonly policy: "rectangular-anchors-v1"; readonly modelId: string; readonly baseRevision: number;
    readonly inputDigest: string; readonly moveSpaceId: string; readonly keptIds: readonly string[]; readonly options: readonly SpaceRegionLayoutOption[];
    readonly rejected: readonly { readonly id: string; readonly reason: string }[]; readonly selectedId?: string;
    readonly editBasis?: SpaceRegionEditBasis;
    readonly carried?: { readonly adoptedSpaceIds: readonly string[]; readonly fromRevision: number; readonly toRevision: number } };

export interface SpaceEditSpec {
  /** With a complete read, recover the boundary of an unsplit room using its saved seed. */
  readonly retrace?: true;
  readonly number?: string;
  readonly name?: string;
  readonly level?: string;
  readonly outline?: readonly PlanPoint[];
  /** Space-use id/name, explicit `PinnedSpaceUse`, or `null` to clear. */
  readonly use?: SpaceUseInput | null;
  /** Explicit occupant count, or `null` to fall back to the space use's default density. */
  readonly occupants?: number | null;
  readonly ceilingHeight?: Measure | null;
  readonly slabToSlab?: Measure | null;
  readonly note?: string | null;
}

export interface LevelSpec {
  readonly name: string;
  /** Its height above the project's zero. */
  readonly elevation: Measure;
  /** True for an occupied building story, false for a ceiling/roof/parapet datum reference. */
  readonly buildingStory?: boolean;
  readonly id?: string;
}

export interface SpaceInWallsSpec {
  readonly level: string;
  /** A point inside the room: the kernel traces the walls around it. */
  readonly inside: PlanPoint;
  readonly number?: string;
  readonly name?: string;
  /** Built-in/pack space-use id (`"office_space"`, `"conference_meeting"`, …) or explicit `PinnedSpaceUse`. */
  readonly use?: SpaceUseInput;
  /** Explicit occupant count override (applied right after tracing the walls). */
  readonly occupants?: number;
  readonly id?: string;
}

function resolveSpaceUse(ctx: ScriptContext, input: SpaceUseInput): PinnedSpaceUse {
  const allowParamRates = hasSliceFeature(ctx, SPACES_PARAMETER_RATES_FEATURE);
  if (typeof input !== "string") {
    if (!allowParamRates && input.parameterRates) {
      const { parameterRates: _drop, ...rest } = input;
      return rest;
    }
    return input;
  }
  const key = input.trim().toLowerCase();
  const catalog = onWorkingIfAny(ctx, () => spaceUseCatalog().catalog) ?? spaceUseCatalog().catalog;
  const row = catalog.rows.find((r) => r.id.toLowerCase() === key) ?? catalog.rows.find((r) => r.name.toLowerCase() === key);
  if (!row) {
    throw new ScriptRunError(
      `No space use "${input}". Available: ${catalog.rows.map((r) => r.id).join(", ")}.`,
    );
  }
  const targets = onWorkingIfAny(ctx, () => spaceUseRateTargets()) ?? spaceUseRateTargets();
  const pinned = pinSpaceUse(catalog.libraryId, row, targets);
  if (typeof pinned === "string") throw new ScriptRunError(pinned);
  const cmd = pinnedUseForCommand(pinned);
  if (!allowParamRates && cmd.parameterRates) {
    const { parameterRates: _drop, ...rest } = cmd;
    return rest;
  }
  return cmd;
}

/** Where to look: an element (a part's base), or a point on a level. */
export type SurfacesTargetSpec =
  | { readonly element: string }
  | { readonly at: { readonly x: Measure; readonly y: Measure }; readonly level?: string; readonly elevation?: Measure };

/** A linked model's storeys (from the host, or the script's own values) to match the model's levels to. */
export interface LevelSyncSpec {
  /** The linked model's id. */
  readonly reference: string;
  readonly storeys: readonly { readonly storeyId: string; readonly name: string; readonly elevation: Measure; readonly levelId?: string }[];
}

function storeysOf(ctx: ScriptContext, spec: LevelSyncSpec): SyncStorey[] {
  return spec.storeys.map((s) => ({ storeyId: s.storeyId, name: s.name, elevationMm: mm(s.elevation, `Storey ${s.name} elevation`), levelId: s.levelId ?? ctx.id("level") }));
}

/** Real-scale ACT ceiling tile grid definition: exact 2'×4' / 2'×2' preset or custom tile dimensions, with anchor origin and rotation. */
export type CeilingGridSpec =
  | {
      /** Standard imperial tile pitch: `"2x4"` (48"×24" = 1219.2×609.6 mm) or `"2x2"` (24"×24" = 609.6×609.6 mm). */
      readonly preset: "2x4" | "2x2";
      readonly origin?: PlanPoint;
      readonly rotationDeg?: number;
    }
  | {
      readonly preset?: undefined;
      /** Tile pitch along local X (e.g. `units.ft(4)` for a 2'×4' tile or `units.ft(2)` for 2'×2'). */
      readonly spacingX: Measure;
      /** Tile pitch along local Y (e.g. `units.ft(2)`). */
      readonly spacingY: Measure;
      readonly origin?: PlanPoint;
      readonly rotationDeg?: number;
    };

function ceilingGridMm(spec: CeilingGridSpec): CeilingGrid {
  const spacingXMm = "preset" in spec && spec.preset ? (spec.preset === "2x4" ? TILE_4FT_MM : TILE_2FT_MM) : mm((spec as { spacingX: Measure }).spacingX, "Ceiling grid spacingX");
  const spacingYMm = "preset" in spec && spec.preset ? TILE_2FT_MM : mm((spec as { spacingY: Measure }).spacingY, "Ceiling grid spacingY");
  return {
    spacingXMm,
    spacingYMm,
    ...(spec.origin ? { origin: planMm(spec.origin, "Ceiling grid origin") } : {}),
    ...(spec.rotationDeg !== undefined ? { rotationDeg: spec.rotationDeg } : {}),
  };
}

/** A ceiling: its outline on plan and its height above the level. */
export interface CeilingSpec {
  /** The level it is on: its id, or the name of exactly one level the script read. */
  readonly level: string;
  /** Corners in order (either direction). */
  readonly outline: readonly PlanPoint[];
  /** Height of its underside above the level (where it is measured on a sloped one: `reference`, else the first corner). */
  readonly height: Measure;
  /** How thick it is, up from its underside. Absent: its type's thickness, else drawn 20 mm thick. */
  readonly thickness?: Measure;
  /** The space it is in (its id); absent: in none (a canopy, an open area). */
  readonly space?: string;
  /** Openings cut out of it, each an outline. Small holes can be below the room area minimum. */
  readonly holes?: readonly (readonly PlanPoint[])[];
  /** A sloped ceiling: the direction it rises toward (degrees counter-clockwise from east) and its rise over run (0.25 is 3 in 12). */
  readonly slope?: { readonly directionDeg: number; readonly pitch: number };
  /** Where `height` is measured on a sloped ceiling. */
  readonly reference?: PlanPoint;
  /** Ceiling form: flat (drop/ACT), sloped, floating acoustic cloud, soffit, or open_to_structure. */
  readonly form?: "flat" | "sloped" | "cloud" | "soffit" | "open_to_structure";
  /** Explicit real-scale ACT ceiling tile grid (`{ preset: "2x4" | "2x2" }` or custom `spacingX`/`spacingY`, `origin`, `rotationDeg`). */
  readonly grid?: CeilingGridSpec;
  /** A ceiling type the model has (what it is made of: an acoustic tile, gypsum board). */
  readonly typeId?: string;
  /** Registered material id (from `building.materials()`), e.g. `"architecture.act_ceiling"` or `"architecture.gypsum_partition"`. */
  readonly material?: string;
  readonly id?: string;
}

/** The kinds that bound rooms in the add-ons in force (walls, separation lines, an add-on's partitions) the script neither read nor drew, when nothing that bounds rooms is in its model; else null. */
function unreadBounding(ctx: ScriptContext): readonly { readonly kind: string; readonly label: string }[] | null {
  return (
    onWorkingIfAny(ctx, (model) => {
      const rows = activePackSet().items(BOUNDING_ELEMENT_POINT);
      const kinds = new Set(rows.map((r) => r.kind));
      for (const id in model.elements) if (kinds.has(model.elements[id]?.kind ?? "")) return null;
      const unread = rows.filter((r) => {
        try {
          ctx.model.ofKind(r.kind);
          return false;
        } catch (err) {
          if (err instanceof ScriptReadError) return true;
          throw err;
        }
      });
      return unread.length > 0 ? unread.map((r) => ({ kind: r.kind, label: r.label })) : null;
    }) ?? null
  );
}

export interface RoomSpec {
  readonly level: string;
  readonly number: string;
  readonly name: string;
  /** Corners in order (either direction), on wall centrelines or faces. */
  readonly outline: readonly PlanPoint[];
  readonly id?: string;
}

/** A survey benchmark recorded on the project site CRS. */
export interface SiteBenchmarkSpec {
  readonly id: string;
  readonly name: string;
  readonly elevation: Measure;
  readonly easting?: Measure;
  readonly northing?: Measure;
  readonly description?: string;
}

/** Projected coordinate reference system, horizontal/vertical datum, linear unit, grid factor, and benchmarks on the site. */
export interface SiteCrsSpec {
  readonly crsCode?: string;
  readonly crsLabel?: string;
  readonly horizontalDatum?: string;
  readonly verticalDatum?: string;
  readonly linearUnit?: SiteLinearUnit;
  readonly gridScaleFactor?: number;
  readonly benchmarks?: readonly SiteBenchmarkSpec[];
  /**
   * Project zero's elevation in the vertical datum: `ft(15)` with
   * `verticalDatum: "NAVD88"` makes project zero read 15.00' NAVD88, so
   * views set to datum elevations print contours, spot grades and FFE in NAVD88.
   * Benchmarks record surveyed monuments; they don't move project zero.
   * Moves the project vertically on the site (`set_project_origin`,
   * `relocate_project`); model coordinates and the site's easting and
   * northing stay put.
   */
  readonly projectBaseElevation?: Measure;
}

/** Query elevation and slope at a plan point across registered terrain/grading surfaces. */
export interface SurfaceElevationSpec {
  readonly x: Measure;
  readonly y: Measure;
  readonly elementId?: string;
  readonly kinds?: readonly string[];
  readonly pick?: "highest" | "lowest" | "first";
}

const TRIM_PROFILE_OPTIONS = knownOptionKeys<{ readonly projection?: Measure; readonly height?: Measure }>({ projection: true, height: true });

/** Compile-time checked option allow-lists so misspelled keys in variable/spread specs fail loudly. */
const LEVEL_OPTIONS = knownOptionKeys<LevelSpec>({ name: true, elevation: true, buildingStory: true, id: true });
const SPACE_IN_WALLS_OPTIONS = knownOptionKeys<SpaceInWallsSpec>({ level: true, inside: true, number: true, name: true, use: true, occupants: true, id: true });
const CHAIN_OPTIONS = knownOptionKeys<ChainSpec>({ level: true, points: true, closed: true, typeId: true, thickness: true, height: true, top: true, base: true, topLevel: true, topOffset: true, material: true, classId: true, values: true, label: true, id: true });
const WALL_OPTIONS = knownOptionKeys<WallSpec>({ level: true, from: true, to: true, typeId: true, thickness: true, height: true, top: true, base: true, topLevel: true, topOffset: true, material: true, classId: true, values: true, label: true, id: true });
const STRUCTURAL_WALL_OPTIONS = knownOptionKeys<StructuralWallSpec>({ level: true, from: true, to: true, typeId: true, thickness: true, height: true, top: true, base: true, topLevel: true, topOffset: true, material: true, values: true, label: true, id: true, kind: true, mark: true, fc: true, reinforcementNotes: true });
const STAIR_OPTIONS = knownOptionKeys<Parameters<typeof building.stair>[1]>({
  level: true, from: true, to: true, width: true, topLevel: true, arrivalSlabId: true, risers: true,
  flightRisers: true, flight1Risers: true, form: true, turn: true,
  landingDepth: true, wellGap: true, material: true, id: true,
});
/** Rough cut dimensions include the jambs and head. */
export interface CasedOpeningSpec extends OpeningSpec {
  readonly width: Measure;
  readonly height: Measure;
}
/** A section's corners, the first one repeated last not counted again (a sweep's section is closed either way). */
function sweepSectionCorners(section: readonly { readonly x: number; readonly y: number }[]): number {
  const first = section[0];
  const last = section[section.length - 1];
  return section.length > 3 && first && last && first.x === last.x && first.y === last.y ? section.length - 1 : section.length;
}
const MAT_KEYS = knownOptionKeys<RebarMatSpec & { level: string }>({
  level: true, at: true, xLength: true, yLength: true, xCount: true, yCount: true, diameter: true, spacing: true,
  bottomCenter: true, lower: true, clearGap: true, mark: true,
});
const SWEEP_OPTIONS = knownOptionKeys<Parameters<typeof building.sweep>[1]>({ level: true, points: true, closed: true, section: true, side: true, base: true, material: true, mark: true, id: true });
const SWEEP_ALONG_WALL_OPTIONS = knownOptionKeys<Parameters<typeof building.sweepAlongWall>[2]>({ section: true, side: true, height: true, extend: true, material: true, mark: true, id: true });
const OPENING_KEYS = {
  wall: true, along: true, width: true, height: true, sill: true, side: true, hole: true,
  typeId: true, mark: true, material: true, frameDepth: true, external: true, values: true, id: true,
} as const satisfies Record<keyof OpeningSpec, true>;
const CASED_OPENING_OPTIONS = knownOptionKeys<CasedOpeningSpec>(OPENING_KEYS);
const DOOR_OPTIONS = knownOptionKeys<DoorSpec>({
  ...OPENING_KEYS, operation: true, hinge: true, swing: true,
  handing: true, fireRating: true, pocket: true, glazedLeaf: true, glazingDividers: true,
});
const SECTIONAL_DOOR_OPTIONS = knownOptionKeys<SectionalDoorSpec>({
  ...OPENING_KEYS, newTypeId: true, trackRadiusIn: true, liftType: true, highLift: true,
  sections: true, operator: true, operatorSide: true,
});
const WINDOW_OPTIONS = knownOptionKeys<WindowSpec>({ ...OPENING_KEYS, partitioning: true });
export interface WallOpeningSpec extends OpeningSpec {
  /** Round through-bore. Give this instead of width and height. Sill is the bottom tangent. */
  readonly diameter?: Measure;
}
const WALL_OPENING_OPTIONS = knownOptionKeys<WallOpeningSpec>({ diameter: true, ...OPENING_KEYS });
interface SetPartHostSpec { readonly parts: string | PlacedPart | readonly (string | PlacedPart)[]; readonly onSlab: string | null; readonly curb?: Measure | null }
/** The kit accepts a single placement result, an id, or a list mixing the two. */
function placedPartIds(parts: SetPartHostSpec["parts"]): string[] {
  if (typeof parts === "string") return [parts];
  if ("id" in parts) return [parts.id];
  return parts.map(part => typeof part === "string" ? part : part.id);
}
const SET_HOST_OPTIONS = knownOptionKeys<SetPartHostSpec>({ parts: true, onSlab: true, curb: true });
const PLACE_OPTIONS = knownOptionKeys<PlaceSpec>({
  level: true, type: true, definition: true, at: true, height: true, rotationDeg: true, mark: true,
  values: true, onSlab: true, curb: true, onWall: true, mount: true, zone: true, id: true,
});

/** `equipment.setClass`: the parts (or the part type whose placed parts) take the class; null clears it. */
export interface SetPartClassSpec {
  /** Placed parts, by id or as `equipment.place` returned them. */
  readonly parts?: string | PlacedPart | readonly (string | PlacedPart)[];
  /** A part type: every part of it placed so far takes the class. */
  readonly type?: string;
  /** A class id the model knows (`"struct.framing_part"`: building structure), or null to clear the part's own class. */
  readonly classId: string | null;
}
const SET_PART_CLASS_OPTIONS = knownOptionKeys<SetPartClassSpec>({ parts: true, type: true, classId: true });

/** `equipment.changeLevel`: the parts, the level they go to, what stays the same, and the slab they stand on there. */
export interface ChangeLevelSpec {
  /** The placed parts: ids, or what `equipment.place` returned. */
  readonly parts: string | PlacedPart | readonly (string | PlacedPart)[];
  /** The level they go to: its id, or the name of exactly one level the script read. */
  readonly level: string;
  /** "offset" (default): the same height above the new level. "elevation": the same elevation in the building. */
  readonly keep?: "offset" | "elevation";
  /** The slab each stands on at the new level (null: none). Left out: its host is kept and checked. */
  readonly onSlab?: string | null;
}

/** Where `equipment.changeLevel` put each part, read before the edit. */
export interface ChangedLevel {
  readonly levelId: string;
  readonly keep: "offset" | "elevation";
  /** Each part: the level it came from, its height above the new level and its elevation there, mm. */
  readonly parts: readonly { readonly id: string; readonly fromLevelId: string; readonly offsetMm: number; readonly elevationMm: number }[];
}

const CHANGE_LEVEL_OPTIONS = knownOptionKeys<ChangeLevelSpec>({ parts: true, level: true, keep: true, onSlab: true });

function arrivalSlabValue<T extends string | null>(ctx: ScriptContext, slabId: T) {
  const slice = sliceOf(ctx);
  if (slabId !== null && slice && !sliceHoldsAll(slice, "slab") && !ctx.model.find(slabId)) {
    throw new ScriptReadError(`The arrival slab ${slabId} is outside this read or missing. Add its id to reads.ids or "slab" to reads.kinds.`);
  }
  return { "architecture.arrival_slab": slabId };
}

const INSULATION_OPTIONS = knownOptionKeys<Parameters<typeof building.rafterInsulation>[1]>({
  id: true, roof: true, facetIndex: true, rafters: true, startEdge: true, endEdge: true, material: true, thickness: true,
});

function insulationThickness(ctx: ScriptContext, thickness: Measure) {
  const slice = sliceOf(ctx);
  if (slice && !slice.complete) {
    const cutters = activePackSet().items(HOST_VOID_POINT).filter(row => row.hostKinds.includes("architecture.roof"));
    const missing = ["beam", "element_type", "level", ...cutters.map(row => row.kind)].filter(kind => !sliceHoldsAll(slice, kind));
    if (missing.length) throw new ScriptReadError(`Include ${missing.join(", ")} in reads.kinds to check the roof and framing.`);
  }
  if (!thickness) throw new Error("Give the insulation thickness perpendicular to the roof.");
  return { [INSULATION_THICKNESS]: mm(thickness, "Insulation thickness") };
}

/** `building.createPhase`: a construction phase and where it goes in time. */
export interface PhaseSpec {
  readonly name: string;
  /** The phase it comes right after (id or name); null: first; absent: last. */
  readonly after?: string | null;
  /** Default `phase-<name>`. */
  readonly id?: string;
}

function phaseSlug(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `phase-${slug || "new"}`;
}

/** A phase name or position depends on the project's complete phase order, even for one wall. */
function withPhaseOrder<T>(ctx: ScriptContext, helper: string, read: (model: ModelState) => T): T {
  return onWorking(ctx, helper, (model) => {
    const slice = sliceOf(ctx);
    if (!slice || !sliceHoldsAll(slice, "organization")) {
      throw new ScriptReadError(`${helper} needs the saved phase order. Include "organization" in reads.kinds along with the elements to check.`);
    }
    return read(model);
  });
}

/** A live phase by id, else by name (case-insensitive); refused in words, listing the phases, when neither matches. */
function phaseIdIn(model: ModelState, ref: string): string {
  const org = organizationOf(model);
  if (org.phaseIndex.has(ref)) return ref;
  const low = ref.trim().toLowerCase();
  const byName = org.phases.find((p) => p.entry.name.trim().toLowerCase() === low);
  if (byName) return byName.id;
  throw new ScriptRunError(`There is no phase "${ref}". The phases, in order: ${org.phases.map((p) => `${p.entry.name} (${p.id})`).join(", ")}. Read them with reads: { kinds: ["organization"] } or { all: true }.`);
}

type ScriptAssemblyLayer = { readonly materialId: string; readonly thickness: Measure };
type AssemblyThermalOptions = {
  readonly includeAirFilms?: boolean;
  /** Stop the script when the assembly has a layer without thermal data, or no layer thicker than 0 mm, instead of returning null R and U. */
  readonly requireComplete?: boolean;
};

/** Refuses an assembly `building.assemblyThermal` can't rate, naming every layer at fault. */
function refuseIncompleteAssembly(summary: AssemblyThermalSummary, readsProject: boolean): void {
  if (summary.totalThicknessMm === 0) {
    throw new ScriptRunError("building.assemblyThermal: the assembly has no layer thicker than 0 mm, so it has no R-value of its own. Supply at least one.");
  }
  if (summary.missingLayers.length === 0) return;
  const needsCtx = !readsProject && summary.missingLayers.some((m) => m.missing === "material" && m.materialId.startsWith("project."));
  throw new ScriptRunError(
    `building.assemblyThermal: incomplete assembly, no R-value or U-value: ${summary.missingLayers.map(assemblyMissingLayerWords).join("; ")}. ` +
      (needsCtx
        ? "To read the model's own project.… materials, pass ctx first: building.assemblyThermal(ctx, layers, opts)."
        : "building.materials(ctx) lists each material's thermalConductivityWPerMK."),
  );
}

/** `building.assemblyThermal`: layers alone (add-on materials), or the script's ctx first with layers or a layer set id. */
interface AssemblyThermalFn {
  (layers: readonly ScriptAssemblyLayer[], opts?: AssemblyThermalOptions): AssemblyThermalSummary;
  (ctx: ScriptContext, layersOrLayerSetId: readonly ScriptAssemblyLayer[] | string, opts?: AssemblyThermalOptions): AssemblyThermalSummary;
}

function assemblyThermal(
  first: ScriptContext | readonly ScriptAssemblyLayer[],
  second?: readonly ScriptAssemblyLayer[] | string | AssemblyThermalOptions,
  third?: AssemblyThermalOptions,
): AssemblyThermalSummary {
  const withCtx = !Array.isArray(first) && mayBeScriptContext(first);
  const ctx = withCtx ? (first as ScriptContext) : undefined;
  const subject = withCtx ? second : first;
  const opts = (withCtx ? third : second) as AssemblyThermalOptions | undefined;
  const elements = ctx ? onWorkingIfAny(ctx, (model) => model.elements) : undefined;
  const thermalOpts = { ...(opts?.includeAirFilms !== undefined ? { includeAirFilms: opts.includeAirFilms } : {}), ...(elements ? { elements } : {}) };
  let assembly: MaterialLayerSet;
  if (typeof subject === "string") {
    const set = ctx ? (onWorkingIfAny(ctx, (model) => layerSetIn(model.elements, subject)) ?? layerSetIn(undefined, subject)) : layerSetIn(undefined, subject);
    if (!set) {
      throw new ScriptRunError(`building.assemblyThermal: unknown layer set "${subject}". List them with rendering.layerSets(ctx); save one with rendering.defineLayerSet(ctx, …).`);
    }
    assembly = set;
  } else if (Array.isArray(subject)) {
    const layers = (subject as readonly ScriptAssemblyLayer[]).map((l, i) => ({ materialId: l.materialId, thicknessMm: mm(l.thickness, `Layer ${i + 1} thickness`) }));
    assembly = { id: "script-assembly", layers };
  } else {
    throw new ScriptRunError("building.assemblyThermal takes layers ([{ materialId, thickness }]), or ctx then layers or a layer set id.");
  }
  // A negative thickness would otherwise disappear from the thermal sum.
  if (opts?.requireComplete && assembly.layers.length > 0) {
    const checked = readMaterialLayerSet(assembly);
    if (!checked.ok) throw new ScriptRunError(`building.assemblyThermal: ${checked.reason}.`);
  }
  const summary = assemblyThermalSummary(assembly, thermalOpts);
  if (opts?.requireComplete) refuseIncompleteAssembly(summary, elements !== undefined);
  return summary;
}

/** What a steel beam prints on a framing plan, as `building.annotateBeam` takes it. */
export interface BeamAnnotationSpec {
  /** Kips at the start end; null clears it (unknown, never zero). */
  readonly reactionStart?: number | null;
  readonly reactionEnd?: number | null;
  /** Where the reactions came from. Kept in the model, never printed. */
  readonly reactionSource?: string | null;
  readonly studs?: number | null;
  readonly gradeNote?: string | null;
  readonly startConnection?: "moment" | "shear" | null;
  readonly endConnection?: "moment" | "shear" | null;
  readonly tosReference?: string | null;
}
const BEAM_ANNOTATION_OPTIONS: ReadonlySet<string> = new Set(["reactionStart", "reactionEnd", "reactionSource", "studs", "gradeNote", "startConnection", "endConnection", "tosReference"]);

/** What a steel column prints on a framing plan, as `building.annotateColumn` takes it. */
export interface ColumnAnnotationSpec {
  readonly footing?: string | null;
  readonly basePlate?: string | null;
  readonly basePlateSize?: string | null;
  readonly note?: string | null;
  readonly gradeNote?: string | null;
}
const COLUMN_ANNOTATION_OPTIONS: ReadonlySet<string> = new Set(["footing", "basePlate", "basePlateSize", "note", "gradeNote"]);

export const building = {
  /** Record the flag and its evidence together. Replacing an existing decision requires its exact id. */
  setSprinklered(ctx: ScriptContext, spec: SprinkleredSpec, replaceId?: string): string {
    const current = readSprinklered(ctx);
    if (current.status === "conflict") throw new ScriptRunError("Resolve the conflicting sprinklered decisions before recording another.");
    if ((current.determinationId ?? undefined) !== replaceId) {
      throw new ScriptRunError("Read checks.sprinklered and pass the current determinationId to replace an existing decision.");
    }
    const decision = sprinkleredDecision(spec);
    return replaceId
      ? ctx.decisions.supersede({ determinationId: replaceId, ...decision })
      : ctx.decisions.record(decision);
  },
  /** Review or stage one type-default mounted part on a different native storey wall. */
  storeyWallFacePartCopy,
  /** Read the exact native delete outcome and known direct relationships without deleting anything. */
  previewSpaceDelete(ctx: ScriptContext, spaceId: string, expected?: SpaceRejoinSnapshot): SpaceDeletePreview {
    return previewSpaceDelete(ctx, spaceId, expected);
  },
  /** Measure only explicitly selected saved native levels; no current script edits. */
  levelAreaCoverage(ctx: ScriptContext, input: SavedLevelCoverageSpec): SavedLevelCoverage {
    return onWorking(ctx, "building.levelAreaCoverage", (model) => {
      const slice = onUneditedInput(ctx, "building.levelAreaCoverage", (saved, source) => saved === model ? source : undefined);
      const snapshot = { modelId: model.modelId, revision: model.revision };
      if (!slice || slice.modelId !== snapshot.modelId || slice.revision !== snapshot.revision) {
        return { state: "not_checked", reason: "Read a saved model without proposing edits in the same script.", ids: [], snapshot };
      }
      if (input.expected && (input.expected.modelId !== snapshot.modelId || input.expected.revision !== snapshot.revision)) {
        return { state: "not_checked", reason: "The model or saved revision changed. Select the level evidence again.", ids: [], snapshot };
      }
      // Match ctx.model.levels() declarations even when IDs happen to cover this snapshot.
      if (!sliceHoldsAll({ reads: slice.reads }, "level")) {
        return { state: "not_checked", reason: "The native levels are not in this read. Add reads.levels.", ids: [], snapshot };
      }
      return { ...nativeLevelCoverage((id) => ctx.model.find(id), ctx.model.levels().filter((el) => el.kind === "level"), input), snapshot };
    });
  },

  /** Copies parts, runs, fittings (hosted taps included) and ceilings or soffits to other levels as one edit: typical floors. Links inside the set are rewired; links leaving it are reported as open ends. */
  copyToLevels,
  /** A linked model's walls, exterior doors and windows, rooms, floor and roof on one level, drawn as native analytical stand-ins (`analytical.stand_in`) so loads and the energy model have a closed shell. Reports what it left out, merged, moved and could not close. */
  thermalShellFromLink,
  readCampusFootprints,
  scaffoldCampus,
  readCampusDisciplineHandoff,
  /** Review named handling routes and equipment against saved plan footprints. */
  materialFlow,
  /** Routes a person can take across one level past what stands there, each checked exactly: length, narrowest width and what bounds it. Read-only. */
  pathOfTravel,
  compareMaterialFlowAlternatives,
  /** Checked dimensions, axis slopes, rectangular 3D members and section intersections. No model edit. */
  previewAssetBasis(basis: AssetDesignBasis) {
    return generateAssetBasis(basis);
  },
  /** Compare revisions of one design basis by stable ID. A registered frame change is reported separately. */
  compareAssetBases(previous: AssetDesignBasis, revised: AssetDesignBasis) {
    return compareAssetBases(previous, revised);
  },
  /** Author fresh native datum lines and specified 3D member candidates; no overwrite or approval of engineering. */
  placeAssetBasis(ctx: ScriptContext, basis: AssetDesignBasis, spec: { readonly level: string; readonly reviewedSha256: string }) {
    const proof = generateAssetBasis(basis);
    if (proof.sha256 !== spec.reviewedSha256) throw new ScriptRunError("The design basis changed since review. Preview the new revision before placing datum lines.");
    // The local geometry is deliberately independent of a verified shared-survey transform.
    // Native datum coordinates are quantized by create_element; never round an authored grid silently.
    for (const row of proof.grids) {
      for (const point of [row.a, row.b]) if ([point.x, point.y].some((n) => Math.abs(n - round(n)) > 1e-8)) {
        throw new ScriptRunError("This native grid requires positions on the model's 0.001 mm placement grid. The exact design basis remains available for review.");
      }
    }
    const levelId = levelOf(ctx, spec.level);
    const grids = proof.grids.map((row): CreateElement => ({
      type: "create_element", elementId: row.id, levelId, kind: "grid",
      placement: { kind: "line", start: { x: row.a.x, y: row.a.y }, end: { x: row.b.x, y: row.b.y } }, label: row.label,
    }));
    return { gridIds: grids.map((grid) => grid.elementId), ...placeAssetMembers(ctx, proof, levelId, grids), proof };
  },
  /** Sets the model's display unit system (`"imperial"` or `"metric"`). No-op when the model already uses `unitSystem`; otherwise emits `set_model_unit_system`. */
  setUnitSystem(ctx: ScriptContext, unitSystem: "imperial" | "metric"): void {
    if (unitSystem !== "imperial" && unitSystem !== "metric") {
      throw new ScriptRunError(`Unknown unitSystem "${String(unitSystem)}". Expected "imperial" or "metric".`);
    }
    const current = onWorkingIfAny(ctx, (model) => unitSystemOf(model)) ?? "imperial";
    if (current === unitSystem) return;
    ctx.edit({ type: "set_model_unit_system", expected: current, unitSystem });
  },
  /** Sets projected CRS, horizontal/vertical datum, linear unit (`m`, `ft`, `ftUS`), grid scale factor, and survey benchmarks on the project site. Pass `null` to clear. */
  setSiteCrs(ctx: ScriptContext, spec: SiteCrsSpec | null): void {
    if (spec === null) {
      ctx.edit({ type: "set_site_crs", crs: null });
      return;
    }
    const crs: SiteCrs = {
      ...(spec.crsCode !== undefined ? { crsCode: spec.crsCode } : {}),
      ...(spec.crsLabel !== undefined ? { crsLabel: spec.crsLabel } : {}),
      ...(spec.horizontalDatum !== undefined ? { horizontalDatum: spec.horizontalDatum } : {}),
      ...(spec.verticalDatum !== undefined ? { verticalDatum: spec.verticalDatum } : {}),
      ...(spec.linearUnit !== undefined ? { linearUnit: spec.linearUnit } : {}),
      ...(spec.gridScaleFactor !== undefined ? { gridScaleFactor: spec.gridScaleFactor } : {}),
      ...(spec.benchmarks !== undefined
        ? {
            benchmarks: spec.benchmarks.map((b) => ({
              id: b.id,
              name: b.name,
              elevationMm: mm(b.elevation, `Benchmark ${b.name} elevation`),
              ...(b.easting !== undefined ? { eastingMm: mm(b.easting, `Benchmark ${b.name} easting`) } : {}),
              ...(b.northing !== undefined ? { northingMm: mm(b.northing, `Benchmark ${b.name} northing`) } : {}),
              ...(b.description !== undefined ? { description: b.description } : {}),
            })),
          }
        : {}),
    };
    if (spec.projectBaseElevation === undefined) {
      ctx.edit({ type: "set_site_crs", crs });
      return;
    }
    const site = onWorking(ctx, "building.setSiteCrs", (model) => {
      const slice = sliceOf(ctx);
      if (slice && !sliceHoldsAll(slice, "site") && !model.elements[SITE_ID] && spec.verticalDatum) {
        throw new ScriptReadError('building.setSiteCrs needs the site to set projectBaseElevation. Add "site" to reads.kinds.');
      }
      return siteOf(model);
    });
    const datum = spec.verticalDatum ?? site.crs?.verticalDatum;
    if (!datum?.trim() || /[\r\n]/.test(datum)) throw new ScriptRunError("building.setSiteCrs: projectBaseElevation needs a verticalDatum.");
    // set_project_origin takes the shared elevation of the base point. The
    // point may have been moved vertically away from project zero.
    const elevation = mm(spec.projectBaseElevation, "Project zero elevation") + site.basePoint.z;
    if (!Number.isFinite(elevation)) throw new ScriptRunError("building.setSiteCrs: projectBaseElevation must be finite.");
    if (siteCrsWouldChange(site.crs, crs)) ctx.edit({ type: "set_site_crs", crs });
    if (Math.abs(site.basePointShared.elevation - elevation) > 1e-6) {
      ctx.edit({ type: "set_project_origin", mode: "relocate_project", shared: { ...site.basePointShared, elevation } });
    }
  },
  /** Reads the project site's projected CRS, datum, grid scale factor, and benchmarks (`null` if unset). */
  siteCrs(ctx: ScriptContext): SiteCrs | null {
    return onWorking(ctx, "building.siteCrs", (model) => siteOf(model).crs ?? null);
  },
  /** Samples elevation and slope at `(x, y)` on registered terrain/grading surfaces (`null` outside coverage). */
  surfaceElevation(ctx: ScriptContext, spec: SurfaceElevationSpec): SurfaceSample | null {
    const xMm = mm(spec.x, "Surface query x");
    const yMm = mm(spec.y, "Surface query y");
    return onWorking(ctx, "building.surfaceElevation", (model) =>
      querySurfaceElevation(model.elements, xMm, yMm, {
        ...(spec.elementId !== undefined ? { elementId: asElementId(spec.elementId) } : {}),
        ...(spec.kinds !== undefined ? { kinds: spec.kinds } : {}),
        ...(spec.pick !== undefined ? { pick: spec.pick } : {}),
      }),
    );
  },
  /** A room (number, name, outline) on a level, as the architect's room: what receptacle spacing, room schedules and room templates read. Returns its id. */
  room(ctx: ScriptContext, spec: RoomSpec): string {
    const roomId = spec.id ?? ctx.id("room");
    ctx.edit({ type: "add_architecture", levelId: levelOf(ctx, spec.level), walls: [], openings: [], casework: [], rooms: [{ roomId, number: spec.number, name: spec.name, outline: spec.outline.map((p, i) => planMm(p, `Room corner ${i + 1}`)) }] });
    return roomId;
  },
  /** Read only. Finds unclaimed/overlapping plan area on one rectangular slab, considering only the supplied rooms. */
  floorRoomCoverage(ctx: ScriptContext, slabId: string, roomIds: readonly string[]): FloorRoomCoverage {
    if (!sliceOf(ctx)?.reads.levels && !sliceOf(ctx)?.reads.all) {
      return { status: "not_checked", slabId, reason: "Set reads.levels to true so room and slab levels can be compared.", excluded: [] };
    }
    return floorRoomCoverage((id) => ctx.model.find(id), slabId, roomIds, ctx.model.levels().filter((el) => el.kind === "level"));
  },
  /** Traces one space's values and named native section surfaces at a probe point, without editing. */
  roomAssemblyProvenance(ctx: ScriptContext, spec: RoomAssemblySpec): RoomAssemblyReport {
    const point = planMm(spec.at, "Room assembly probe");
    return onWorking(ctx, "building.roomAssemblyProvenance", (model) => readRoomAssembly(model.elements, spec, point, sliceOf(ctx)?.complete === true));
  },
  /**
   * The floor or roof under an element or point, the ceiling and roof over
   * it, and the structure above, each with its height (mm) and where it came
   * from. Reads both this model's surfaces and any linked sources attached to the run.
   */
  surfacesAt(ctx: ScriptContext, target: SurfacesTargetSpec): Extract<SurfacesAtResult, { ok: true }> {
    const linked = sliceOf(ctx)?.linkedSources ?? [];
    const result = onWorking(ctx, "building.surfacesAt", (model) =>
      surfacesAt(
        model,
        "element" in target
          ? { elementId: asElementId(target.element) }
          : { point: planMm(target.at, "Point"), ...(target.level ? { levelId: asElementId(levelOf(ctx, target.level)) } : {}), ...(target.elevation ? { elevationMm: mm(target.elevation, "Elevation") } : {}) },
        linked,
      ),
    );
    if (!result.ok) throw new ScriptRunError(result.reason);
    return result;
  },
  /** What syncing levels to these storeys would do (add, update, match, unchanged), without changing anything. */
  levelSyncPlan(ctx: ScriptContext, spec: LevelSyncSpec): LevelSyncPlan {
    const storeys = storeysOf(ctx, spec);
    return onWorking(ctx, "building.levelSyncPlan", (model) => planLevelSync(model, spec.reference, storeys));
  },
  /**
   * Adds a construction phase right after another (`after`: its id or name; null: first; absent: last) and returns its id
   * (`id`, default `phase-<name>`). When it lands before phases that already hold work, the preview says so in a report:
   * a view set to it won't draw that work, and anything that already exists belongs in an earlier phase (`building.setPhases`).
   * Site context the add-ons mark as existing conditions (a parcel, setback or easement zone, an existing-ground surface) is
   * created in the first phase already, so it stays visible in every phase after.
   */
  createPhase(ctx: ScriptContext, spec: PhaseSpec): string {
    const id = spec.id ?? phaseSlug(spec.name);
    // The preview counts work in every later phase. Check completeness before staging the edit.
    const after = onCompleteWorking(ctx, "building.createPhase", (model) =>
      spec.after === undefined || spec.after === null ? spec.after : phaseIdIn(model, spec.after),
    );
    ctx.edit({ type: "create_phase", phaseId: id, name: spec.name, ...(after !== undefined ? { after } : {}) });
    const hidden = onWorking(ctx, "building.createPhase", (model) => {
      const org = organizationOf(model);
      const at = org.phaseIndex.get(id) ?? -1;
      const self = org.phases[at];
      if (!self) return null;
      const earlier = org.phases[at - 1];
      return laterPhaseWorkWarning(spec.name, laterPhaseWork(model, org, id, self.entry.order), earlier ? { id: earlier.id, name: earlier.entry.name } : undefined);
    });
    if (hidden) ctx.report(`Phase "${spec.name}": work its views won't draw`, hidden);
    return id;
  },
  /**
   * Sets the phase elements are created in and, optionally, demolished in (phase ids or names; `demolished: null` clears it),
   * as one set_element_phases edit. A demolition before creation is refused in words.
   */
  setPhases(ctx: ScriptContext, ids: readonly string[], spec: { readonly created?: string; readonly demolished?: string | null }): void {
    const [created, demolished] = withPhaseOrder(ctx, "building.setPhases", (model) => [
      spec.created === undefined ? undefined : phaseIdIn(model, spec.created),
      spec.demolished === undefined || spec.demolished === null ? spec.demolished : phaseIdIn(model, spec.demolished),
    ] as const);
    if (created === undefined && demolished === undefined) throw new ScriptRunError("building.setPhases: give created, demolished or both.");
    ctx.edit({ type: "set_element_phases", ids: [...ids], ...(created !== undefined ? { phaseCreated: created } : {}), ...(demolished !== undefined ? { phaseDemolished: demolished } : {}) });
  },
  /**
   * Where each element stands as of one phase (id or name), as a view set to that phase sees it: "new", "existing",
   * "demolished", "temporary" (created and demolished in it), "future" (created later: not drawn) or "gone" (demolished
   * earlier: not drawn). Ids that aren't organized model elements (views, levels, sheets) are left out. Reads only.
   */
  phaseStatus(ctx: ScriptContext, ids: readonly string[], phase: string): Readonly<Record<string, PhaseStatus | "future" | "gone">> {
    return withPhaseOrder(ctx, "building.phaseStatus", (model) => {
      const org = organizationOf(model);
      const at = org.phaseIndex.get(phaseIdIn(model, phase)) ?? 0;
      const out: Record<string, PhaseStatus | "future" | "gone"> = {};
      for (const id of ids) {
        const el = model.elements[id];
        if (!el) throw new ScriptRunError(`building.phaseStatus: ${id} isn't in what the script reads.`);
        if (isOrganized(el)) out[id] = phaseStatusAt(org, el, at);
      }
      return out;
    });
  },
  /** One review of assigning the eligible selected ids to one existing group; does not write. */
  groupAssignmentReview(ctx: ScriptContext, spec: { readonly ids: readonly string[]; readonly group: string }): GroupAssignmentReview {
    if (sliceOf(ctx)?.complete !== true) return { ok: false, message: "Include all model kinds (set reads: { all: true }) before reviewing group assignment, so the review sees the current group, category and element locks." };
    return onWorking(ctx, "building.groupAssignmentReview", (model) => previewGroupAssignment(model, spec.ids, spec.group));
  },
  /** Makes the model's levels match the storeys, as one edit (levels are matched by name and height first). */
  syncLevels(ctx: ScriptContext, spec: LevelSyncSpec): void {
    ctx.edit({ type: "sync_levels", referenceId: spec.reference, storeys: storeysOf(ctx, spec) });
  },

  /** A level at an elevation; returns its id. A level the script read with this name at this elevation is used as it is (a new model starts with "Level 1"). */
  level(ctx: ScriptContext, spec: LevelSpec): string {
    assertKnownOptions(spec, LEVEL_OPTIONS, "level");
    const elevationMm = mm(spec.elevation, "Elevation");
    const existing = existingLevel(ctx, spec.name, elevationMm, spec.id);
    if (existing) return existing;
    const command: CreateLevel = {
      type: "create_level",
      levelId: spec.id ?? ctx.id("level"),
      name: spec.name,
      elevationMm,
      ...(spec.buildingStory !== undefined ? { buildingStory: spec.buildingStory } : {}),
    };
    ctx.edit(command);
    return command.levelId;
  },
  /**
   * Marks a level a building story (true) or a reference datum (false: a
   * ceiling, beam underside, top of steel, roof bearing), over what its name
   * says; null goes back to reading it from the name. Risers routed after this
   * are cut, and their pieces filed, at building stories only, so a branch can
   * be tapped right next to a datum line.
   */
  setBuildingStory(ctx: ScriptContext, level: string, buildingStory: boolean | null): void {
    if (buildingStory !== null && typeof buildingStory !== "boolean") throw new ScriptRunError("building.setBuildingStory takes true (a building story), false (a datum) or null (read it from the level's name).");
    ctx.edit({ type: "update_level", levelId: levelOf(ctx, level), buildingStory });
  },
  /** Whether a level is a building story: its own `buildingStory` when set, else what its name says ("U.S. 4TH FLOOR BEAM", "T.O. STEEL", "Ceiling" are datums). Read the levels (`reads.levels`). */
  isBuildingStory(ctx: ScriptContext, level: string): boolean {
    const id = levelOf(ctx, level);
    const el = ctx.model.find(id);
    if (el?.kind !== "level") throw new ScriptRunError(`building.isBuildingStory: "${level}" isn't a level this script read. Set reads.levels to true.`);
    return isBuildingStoryLevel(el);
  },
  /** A room found from the walls around a point; the kernel refuses an open room in words. Returns the space's id. */
  spaceInWalls(ctx: ScriptContext, spec: SpaceInWallsSpec): string {
    assertKnownOptions(spec, SPACE_IN_WALLS_OPTIONS, "spaceInWalls");
    const unread = unreadBounding(ctx);
    if (unread) {
      const [first] = unread;
      throw new ScriptRunError(
        `building.spaceInWalls traces what bounds the room around the point, but you didn't read ${unread.map((r) => `${r.label.toLowerCase()}s`).join(" or ")}, so this run has none. Add "${first?.kind ?? "wall"}" to reads.kinds${unread.length > 1 ? ` (and ${unread.slice(1).map((r) => `"${r.kind}"`).join(", ")} if those bound it)` : ""}, or draw the walls in the script first.`,
      );
    }
    const use = spec.use !== undefined ? resolveSpaceUse(ctx, spec.use) : undefined;
    const command: SpaceInWalls = {
      type: "place_space_in_walls",
      spaceId: spec.id ?? ctx.id("space"),
      levelId: levelOf(ctx, spec.level),
      seed: planMm(spec.inside, "Point inside the room"),
      ...(spec.number ? { number: spec.number } : {}),
      ...(spec.name ? { name: spec.name } : {}),
      ...(use ? { use } : {}),
    };
    ctx.edit(command);
    if (spec.occupants !== undefined) {
      ctx.edit({ type: "edit_space", spaceId: command.spaceId, occupants: spec.occupants });
    }
    return command.spaceId;
  },
  /** One short straight wall extension that closes the room at the point, or why none can be offered. Never writes. */
  wallGapRepairPreview(ctx: ScriptContext, spec: Pick<SpaceInWallsSpec, "level" | "inside">): WallGapRepairPreview {
    // A partial slice could hide a second candidate, a hosted opening or a
    // room that opens when the wall moves. Don't infer uniqueness from it.
    if (sliceOf(ctx)?.complete !== true) {
      return { ok: false, message: "This run reads only part of the model. Set reads: { all: true } so all model elements and connections are included before checking for a wall-gap repair." };
    }
    return onWorking(ctx, "building.wallGapRepairPreview", (model) => previewWallGapRepair(model, asElementId(levelOf(ctx, spec.level)), planMm(spec.inside, "Point inside the room")));
  },
  /** Walls along the points (one wall per leg). `closed` joins the last point to the first; `top` runs their tops to a level, the structure above, a ceiling or a roof, `base` stands them on the slab below. */
  walls(ctx: ScriptContext, spec: ChainSpec): ChainHandle {
    assertKnownOptions(spec, CHAIN_OPTIONS, "walls");
    return chain(ctx, "wall", spec);
  },
  /** One wall from `from` to `to`; returns its id. `top` and `base` as for `walls`. */
  wall(ctx: ScriptContext, spec: WallSpec): string {
    assertKnownOptions(spec, WALL_OPTIONS, "wall");
    const { from, to, ...rest } = spec;
    return chain(ctx, "wall", { ...rest, points: [from, to] }).element(1);
  },
  /** A structural concrete wall or stem wall from `from` to `to`: `building.wall` with a structural class, concrete material and the mark, f'c and reinforcement note you type. Returns its id. */
  structuralWall(ctx: ScriptContext, spec: StructuralWallSpec): string {
    assertKnownOptions(spec, STRUCTURAL_WALL_OPTIONS, "structuralWall");
    const { kind, mark, fc, reinforcementNotes, values, material, ...rest } = spec;
    let fcPsi: number | undefined;
    if (fc !== undefined) {
      if (fc.kind !== "stress") throw new Error(`fc is a stress (units.of("stress", 4000, "psi")); the value given is a ${fc.kind}.`);
      fcPsi = Math.round(measureIn(fc, "psi") * 100) / 100;
      if (!(fcPsi > 0)) throw new Error("fc must be greater than zero.");
    }
    const structural: Record<string, string | number | boolean> = {
      ...(mark !== undefined && mark.trim() !== "" ? { [WALL_MARK_KEY]: mark.trim() } : {}),
      ...(fcPsi !== undefined ? { [WALL_FC_KEY]: fcPsi } : {}),
      ...(reinforcementNotes !== undefined && reinforcementNotes.trim() !== "" ? { [WALL_REINF_NOTES_KEY]: reinforcementNotes.trim() } : {}),
    };
    return building.wall(ctx, { ...rest, material: material ?? WALL_MATERIAL_ID, classId: kind === "stem" ? STRUCT_STEM_WALL_CLASS : STRUCT_WALL_CLASS, values: { ...(values ?? {}), ...structural } });
  },
  /**
   * A concrete stem wall over a continuous footing: it runs along the footing, its base at the footing's top, `thickness`
   * and `height` (or `topElevation`) as you give them, `align` center, left or right across the footing. Associative by
   * default (the base follows the footing's top); `associative: false` keeps the wall's own elevation and records the
   * footing. Never moves or resizes the footing. A pad, polygon or square footing is refused with the way out (give `from`
   * and `to`). `kind: "structural"` makes a structural concrete wall instead of a stem wall. Returns the wall's id.
   */
  stemWall(ctx: ScriptContext, spec: StemWallSpec): string {
    return stemWallImpl(ctx, spec);
  },
  /** A connected run of stem walls over consecutive footings (`closed` for a perimeter): neighbours end where their centerlines cross, so corners are one joined corner. Returns the wall ids in order. */
  stemWallRun(ctx: ScriptContext, spec: StemWallRunSpec): readonly string[] {
    return stemWallRunImpl(ctx, spec);
  },
  /** Stand a structural wall on a footing (associative or fixed), or free it with `footing: null` (it stays exactly where it is). Returns its support status. */
  setWallSupport(ctx: ScriptContext, spec: SetWallSupportSpec): SupportStatus {
    return setWallSupportImpl(ctx, spec);
  },
  /** Move a structural wall across its footing: `align` center/left/right, or `offset` any distance from the footing's centerline that keeps it over the footing. Length and base are kept. Returns its support status. */
  alignWall(ctx: ScriptContext, spec: AlignWallSpec): SupportStatus {
    return alignWallImpl(ctx, spec);
  },
  /** How a structural wall stands against its footing: ok, moved, stale, off_footing, broken (footing deleted), incompatible or unlinked, with the reason. */
  wallSupport(ctx: ScriptContext, wallId: string): SupportStatus {
    return wallSupportImpl(ctx, wallId);
  },
  /** Append a through-hole to a slab, preserving all previous voids and its identity. */
  floorOpening(ctx: ScriptContext, spec: FloorOpeningSpec): string {
    assertKnownOptions(spec, FLOOR_CUT_KEYS, "floorOpening");
    const floor = ctx.model.get(spec.floor);
    if (floor.kind !== "slab" || floor.placement?.kind !== "area") throw new Error("Expected a floor slab.");
    const { x, y } = planMm(spec.center, "Opening center");
    const positive = (value: Measure, label: string) => {
      const n = mm(value, label);
      if (!Number.isFinite(n) || n <= 0) throw new Error(label + " must be positive.");
      return n / 2;
    };
    let ring: { x: number; y: number }[];
    if (spec.diameter !== undefined && spec.width === undefined && spec.depth === undefined) {
      ring = roundBore({ x, y }, mm(spec.diameter, "Diameter"));
    } else if (spec.diameter === undefined && spec.width !== undefined && spec.depth !== undefined) {
      const a = positive(spec.width, "Width"), b = positive(spec.depth, "Depth");
      ring = [{ x: x-a, y: y-b }, { x: x+a, y: y-b }, { x: x+a, y: y+b }, { x: x-a, y: y+b }];
    } else throw new Error("Specify diameter or both width and depth.");
    ctx.edit({ type: "set_element_placement", elementId: floor.id,
      placement: { ...floor.placement, holes: [...(floor.placement.holes ?? []), ring] } });
    return floor.id;
  },
  /**
   * A turned-down or thickened edge on a slab: concrete `width` wide inside its edge, hanging `depth` below its underside
   * (`profile: "tapered"` narrows it to `bottomWidth` at the bottom). Name the first outline `edge` (and `edges` to follow
   * more than one, mitred at each corner, convex or reflex); say the same `id` again to change it. The slab's thickness and outline
   * are untouched, so thermal and structural readers of them see no change; its `qto.volume` gains the edge concrete and
   * `qto.volume_edge_thickening` reports it alone. Refused: a width or depth of 0 or less (or over 5 m), a taper that isn't
   * narrower at the bottom, a band too wide for its edge (it would close up, cross the slab's other edges or reach a hole) and
   * one that overlaps another. Edits to the slab's outline carry it; if its edge is cut away it stays on the slab, unbound and
   * unmeasured, until the edge returns or `building.removeSlabEdge` removes it. Returns its id.
   */
  slabEdge(ctx: ScriptContext, slabId: string, spec: SlabEdgeSpec): string {
    assertKnownOptions(spec, SLAB_EDGE_KEYS, "slabEdge");
    const slab = ctx.model.get(slabId);
    if (slab.kind !== "slab") throw new ScriptRunError(`${slabId} is a ${String(slab.kind)}; building.slabEdge turns down the edges of a slab.`);
    const id = spec.id ?? ctx.id("slab-edge");
    ctx.edit({
      type: "set_slab_edge_thickening",
      slabId,
      thickeningId: id,
      thickening: {
        ...(spec.edge !== undefined ? { edge: spec.edge } : {}),
        ...(spec.edges !== undefined ? { edgeCount: spec.edges } : {}),
        widthMm: mm(spec.width, "Width"),
        depthMm: mm(spec.depth, "Depth"),
        ...(spec.profile ? { profile: spec.profile } : {}),
        ...(spec.bottomWidth ? { bottomWidthMm: mm(spec.bottomWidth, "Bottom width") } : {}),
      },
    });
    return id;
  },
  /** Remove one turned-down edge from a slab (an unbound one too). */
  removeSlabEdge(ctx: ScriptContext, slabId: string, id: string): void {
    ctx.edit({ type: "set_slab_edge_thickening", slabId, thickeningId: id, thickening: null });
  },
  /**
   * Read only. A slab's outline edges as stored (so `building.slabEdge` can name one), its turned-down edges with
   * whether each is bound, and the concrete: the slab's own, the edges' alone, and the total the takeoff reads.
   */
  slabEdges(ctx: ScriptContext, slabId: string): SlabEdgesRead {
    const slab = ctx.model.get(slabId);
    if (slab.kind !== "slab") throw new ScriptRunError(`${slabId} is a ${String(slab.kind)}; building.slabEdges reads a slab.`);
    const m3 = (v: number): Measure => measure("volume", v, "m3");
    const len = (v: number): Measure => measure("length", v, "mm");
    const n = slab.outline.length;
    const ccw = outlineCcw(slab.outline);
    const reversed = ccw.length === n && n > 0 && ccw[0] !== slab.outline[0];
    // A counter-clockwise outline edge as the stored edge it is: a clockwise outline is walked backwards.
    const stored = (e: number): number => (reversed ? (((n - 2 - e) % n) + n) % n : e);
    const read = readSlabEdgeThickenings(slab, onWorkingIfAny(ctx, unitSystemOf) ?? "imperial");
    const rows = slab.outline.map((from, edge) => {
      const to = slab.outline[(edge + 1) % n]!;
      return { edge, from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y }, length: len(Math.hypot(to.x - from.x, to.y - from.y)) };
    });
    const rings = measuredPlanRings(slab);
    const slabVolume = rings ? (rings.netAreaMm2 * slab.thickness) / 1e9 : 0;
    const thickenings: SlabEdgesRead["thickenings"][number][] = (slab.edgeThickenings ?? []).map((t) => {
      const bound = read.resolved.find((r) => r.thickening.id === t.id);
      const dormant = read.dormant.find((d) => d.thickening.id === t.id);
      return {
        id: t.id,
        profile: t.profile,
        width: len(t.widthMm),
        depth: len(t.depthMm),
        ...(t.bottomWidthMm !== undefined ? { bottomWidth: len(t.bottomWidthMm) } : {}),
        state: bound ? "bound" : dormant?.state ?? "unresolved",
        ...(dormant ? { reason: dormant.reason } : {}),
        edges: bound ? bound.edges.map(stored).sort((a, b) => a - b) : [],
        volume: m3(bound?.volumeM3 ?? 0),
      };
    });
    return { slabId, edges: rows, thickenings, slabVolume: m3(slabVolume), thickeningVolume: m3(read.volumeM3), totalVolume: m3(slabVolume + read.volumeM3) };
  },
  /**
   * Read only. An area element's outline, its holes and its gross, hole and net
   * plan areas (area measures; `units.in_(a.netArea, "ft2")`). Use it to total
   * floor area: a slab's holes are in `placement.holes`, not beside `outline`.
   */
  planArea(ctx: ScriptContext, elementId: string): PlanAreaRead {
    const el = ctx.model.get(elementId);
    const rings = measuredPlanRings(el);
    if (!rings) throw new Error(`${elementId} is a ${String(el.kind)} with no plan outline or invalid holes. building.planArea reads slabs, ceilings, rooms and other elements drawn as an area`);
    const m2 = (mm2: number): Measure => measure("area", mm2 / 1e6, "m2");
    const gross = Math.abs(polygonAreaAndCentroid(rings.outline).areaMm2);
    const net = rings.netAreaMm2;
    const copy = (ring: readonly { readonly x: number; readonly y: number }[]) => ring.map((p) => ({ x: p.x, y: p.y }));
    return {
      elementId,
      kind: String(el.kind),
      outline: copy(rings.outline),
      holes: rings.holes.map(copy),
      grossArea: m2(gross),
      holesArea: m2(Math.max(0, gross - net)),
      netArea: m2(net),
    };
  },
  /** A floor or structural deck slab with this outline (and optional stairwell/atrium `holes`, one-way `spanDirectionDeg`, and live-load `occupancy`); returns its id. A sloped floor (a parking ramp, a topping over sloped double tees): `slope: { directionDeg, pitch }`, rising `pitch` (0.05 is 5%) toward `directionDeg` from its low edge, where `baseOffset` is measured. */
  floor(
    ctx: ScriptContext,
    spec: Omit<ChainSpec, "closed" | "topLevel" | "topOffset" | "top" | "base"> & {
      readonly holes?: readonly (readonly PlanPoint[])[];
      readonly spanDirectionDeg?: number;
      /** Its top's height above the level; on a sloped floor, along its low edge. */
      readonly baseOffset?: Measure;
      /** A sloped floor: the direction it rises toward (degrees counter-clockwise from east) and its rise over run (0.05 is a 5% ramp; at most 1). */
      readonly slope?: { readonly directionDeg: number; readonly pitch: number };
      readonly classId?: string;
      readonly occupancy?: string;
      readonly mark?: string;
    },
  ): string {
    const size = sizeMm({ thickness: spec.thickness });
    const slope = spec.slope ? floorSlope(spec.slope) : undefined;
    const mergedValues =
      spec.material || spec.values || spec.occupancy || spec.mark
        ? {
            ...(spec.values ?? {}),
            ...(spec.material ? { [MATERIAL_ID_KEY]: spec.material } : {}),
            ...(spec.occupancy ? { "struct.occupancy": spec.occupancy } : {}),
            ...(spec.mark ? { mark: spec.mark } : {}),
          }
        : undefined;
    const command: CreateElement = {
      type: "create_element",
      elementId: spec.id ?? ctx.id("slab"),
      levelId: levelOf(ctx, spec.level),
      kind: "slab",
      placement: {
        kind: "area",
        outline: spec.points.map((p, i) => planMm(p, `Outline point ${i + 1}`)),
        ...planHoles(spec.holes, "Slab hole"),
        ...(spec.spanDirectionDeg !== undefined ? { spanDirectionDeg: spec.spanDirectionDeg } : {}),
        ...(slope ? { slope } : {}),
      },
      ...(spec.classId ? { classId: spec.classId } : {}),
      ...(spec.typeId ? { typeId: spec.typeId } : {}),
      ...(spec.baseOffset ? { baseOffsetMm: mm(spec.baseOffset, "Slab offset") } : {}),
      ...(size ? { size } : {}),
      ...(mergedValues ? { values: mergedValues } : {}),
      ...(spec.label ? { label: spec.label } : {}),
    };
    ctx.edit(command);
    return command.elementId;
  },
  /** A flat, single-slope shed, two-slope gable, or four-slope hip roof (`architecture.roof`); returns its id. */
  roof(
    ctx: ScriptContext,
    spec: Omit<ChainSpec, "closed" | "topLevel" | "topOffset" | "top" | "base"> & {
      /** Openings through flat or shed roofs, each a ring of corners in plan. */
      readonly holes?: readonly (readonly PlanPoint[])[];
      readonly form?: "flat" | "shed" | "gable" | "hip";
      readonly slopeRise?: number;
      readonly slopeDirectionDeg?: number;
      readonly baseOffset?: Measure;
    },
  ): string {
    const size = sizeMm({ thickness: spec.thickness });
    const mergedValues =
      spec.material || spec.values || spec.form || spec.slopeRise !== undefined || spec.slopeDirectionDeg !== undefined || spec.baseOffset !== undefined
        ? {
            ...(spec.values ?? {}),
            ...(spec.material ? { [MATERIAL_ID_KEY]: spec.material } : {}),
            ...(spec.form ? { "architecture.roof_form": spec.form.toLowerCase() } : {}),
            ...(spec.slopeRise !== undefined ? { "architecture.slope_rise": spec.slopeRise } : {}),
            ...(spec.slopeDirectionDeg !== undefined ? { "architecture.slope_direction_deg": spec.slopeDirectionDeg } : {}),
            ...(spec.baseOffset !== undefined ? { "architecture.base_offset_mm": mm(spec.baseOffset, "Roof base offset") } : {}),
          }
        : undefined;
    const command: CreateElement = {
      type: "create_element",
      elementId: spec.id ?? ctx.id("roof"),
      levelId: levelOf(ctx, spec.level),
      kind: "architecture.roof",
      placement: {
        kind: "area",
        outline: spec.points.map((p, i) => planMm(p, `Outline point ${i + 1}`)),
        ...planHoles(spec.holes, "Roof hole"),
      },
      ...(spec.typeId ? { typeId: spec.typeId } : {}),
      ...(size ? { size } : {}),
      ...(mergedValues ? { values: mergedValues } : {}),
      ...(spec.label ? { label: spec.label } : {}),
    };
    ctx.edit(command);
    return command.elementId;
  },
  /** One clear rafter bay with plumb ends. Edges are pairs of plan points on the inner rafter faces. */
  rafterInsulation(ctx: ScriptContext, spec: {
    readonly id?: string;
    readonly roof: string;
    readonly facetIndex?: number;
    readonly rafters: readonly [string, string];
    readonly startEdge: readonly [PlanPoint, PlanPoint];
    readonly endEdge: readonly [PlanPoint, PlanPoint];
    readonly material: string;
    readonly thickness: Measure;
  }): string {
    assertKnownOptions(spec, INSULATION_OPTIONS, "rafterInsulation");
    const roof = spec.roof && asRoof(ctx.model.get(spec.roof));
    if (!roof) throw new Error("Give a roof id for the insulation.");
    if (!Array.isArray(spec.rafters) || spec.rafters.length !== 2 || spec.rafters.some(id => typeof id !== "string" || !id))
      throw new Error("Give two rafter ids.");
    const edge = (pair: readonly [PlanPoint, PlanPoint], label: string) => {
      if (!Array.isArray(pair) || pair.length !== 2 || !pair[0]?.x || !pair[0]?.y || !pair[1]?.x || !pair[1]?.y)
        throw new Error(`Give two plan points for the ${label} edge.`);
      return pair.map(p => planMm(p, label + " edge"));
    };
    const outline = [...edge(spec.startEdge, "start"), ...edge(spec.endEdge, "end").reverse()];
    if (!spec.material) throw new Error("Give an insulation material id.");
    const elementId = spec.id ?? ctx.id("insulation");
    ctx.edit({
      type: "create_element", kind: RAFTER_INSULATION_KIND, elementId, levelId: roof.levelId,
      placement: { kind: "area", outline },
      values: {
        "architecture.roof_id": spec.roof, "architecture.rafter_a": spec.rafters[0], "architecture.rafter_b": spec.rafters[1],
        ...(spec.facetIndex !== undefined ? { "architecture.facet_index": spec.facetIndex } : {}),
        [MATERIAL_ID_KEY]: spec.material, ...insulationThickness(ctx, spec.thickness),
      },
    });
    return elementId;
  },
  /** Resize the field along the roof normal, keeping its underside in place. */
  setRafterInsulationThickness(ctx: ScriptContext, elementId: string, thickness: Measure): void {
    const kind: string = ctx.model.get(elementId).kind;
    if (kind !== RAFTER_INSULATION_KIND) throw new Error(`${elementId} is not a rafter insulation field.`);
    ctx.edit({ type: "set_element_values", elementIds: [elementId], values: insulationThickness(ctx, thickness) });
  },
  /** A stair (`architecture.stair`) rising to `topLevel` or the next level. For L/U stairs `to` sets the first flight's direction. Use `arrivalSlabId` to check the actual exit against a floor. Returns the stair id. */
  stair(
    ctx: ScriptContext,
    spec: {
      readonly level: string;
      readonly from: PlanPoint;
      readonly to: PlanPoint;
      readonly width?: Measure;
      readonly topLevel?: string;
      /** Expect the last flight to meet the top of this native slab. Does not adjust the stair or the slab. */
      readonly arrivalSlabId?: string;
      readonly risers?: number;
      /** Explicit two-flight riser split `[flight1, flight2]` (e.g. `[14, 9]`); sets total risers and Flight 1 risers together. */
      readonly flightRisers?: readonly [number, number];
      /** Risers in Flight 1 for a two-flight stair; Flight 2 takes the remainder. */
      readonly flight1Risers?: number;
      readonly form?: "straight" | "l_shape" | "u_shape";
      readonly turn?: "left" | "right";
      readonly landingDepth?: Measure;
      readonly wellGap?: Measure;
      readonly material?: string;
      readonly id?: string;
    },
  ): string {
    assertKnownOptions(spec, STAIR_OPTIONS, "stair");
    const size = sizeMm({ width: spec.width });
    const landingDepthMm = spec.landingDepth !== undefined ? mm(spec.landingDepth, "Stair landing depth") : undefined;
    const wellGapMm = spec.wellGap !== undefined ? mm(spec.wellGap, "Stair well gap") : undefined;
    let totalRisers = spec.risers;
    let flight1Risers = spec.flight1Risers;
    if (spec.flightRisers !== undefined) {
      const [r1, r2] = spec.flightRisers;
      if (!Number.isInteger(r1) || !Number.isInteger(r2) || r1 < 2 || r2 < 2) {
        throw new Error("Stair flightRisers must be two whole numbers of at least 2 (e.g. [14, 9])");
      }
      if (totalRisers !== undefined && totalRisers !== r1 + r2) {
        throw new Error(`Stair risers (${totalRisers}) does not match flightRisers sum (${r1} + ${r2} = ${r1 + r2})`);
      }
      if (flight1Risers !== undefined && flight1Risers !== r1) {
        throw new Error(`Stair flight1Risers (${flight1Risers}) conflicts with flightRisers[0] (${r1})`);
      }
      totalRisers = r1 + r2;
      flight1Risers = r1;
    }
    const mergedValues =
      spec.topLevel || spec.arrivalSlabId !== undefined || totalRisers !== undefined || flight1Risers !== undefined || spec.form || spec.turn || landingDepthMm !== undefined || wellGapMm !== undefined || spec.material
        ? {
            ...(spec.topLevel ? { "architecture.top_level": levelOf(ctx, spec.topLevel) } : {}),
            ...(spec.arrivalSlabId !== undefined ? arrivalSlabValue(ctx, spec.arrivalSlabId) : {}),
            ...(totalRisers !== undefined ? { "architecture.risers": totalRisers } : {}),
            ...(flight1Risers !== undefined ? { "architecture.flight1_risers": flight1Risers } : {}),
            ...(spec.form ? { "architecture.stair_form": spec.form.toLowerCase() } : {}),
            ...(spec.turn ? { "architecture.stair_turn": spec.turn.toLowerCase() } : {}),
            ...(landingDepthMm !== undefined ? { "architecture.landing_depth_mm": landingDepthMm } : {}),
            ...(wellGapMm !== undefined ? { "architecture.well_gap_mm": wellGapMm } : {}),
            ...(spec.material ? { [MATERIAL_ID_KEY]: spec.material } : {}),
          }
        : undefined;
    const command: CreateElement = {
      type: "create_element",
      elementId: spec.id ?? ctx.id("stair"),
      levelId: levelOf(ctx, spec.level),
      kind: "architecture.stair",
      placement: { kind: "line", start: planMm(spec.from, "Stair foot"), end: planMm(spec.to, "Stair top") },
      ...(size ? { size } : {}),
      ...(mergedValues ? { values: mergedValues } : {}),
    };
    ctx.edit(command);
    return command.elementId;
  },
  /** Set or change the native slab expected at a stair's upper exit. Pass null to clear the expectation. */
  setStairArrival(ctx: ScriptContext, stairId: string, slabId: string | null): void {
    const kind: string = ctx.model.get(stairId).kind;
    if (kind !== "architecture.stair") throw new Error(`${stairId} is not a native stair.`);
    ctx.edit({ type: "set_element_values", elementIds: [stairId], values: arrivalSlabValue(ctx, slabId) });
  },
  /**
   * A guardrail or handrail (`architecture.railing` → `IfcRailing`) along a straight segment (`from` → `to`) or
   * continuous polyline (`points`); defaults to 42" IBC commercial height; returns its id. `closed: true` (or a last
   * point equal to the first) runs it on round to its first point as one continuous loop, a post at every corner.
   * The path takes up to 512 points (`RAILING_PATH_MAX_POINTS`), sent as plan geometry (a `polyline` placement), so a
   * guard round a curved balcony or a fountain drawn as a ring of many sides is one railing with no joints.
   */
  railing(
    ctx: ScriptContext,
    spec: {
      readonly level: string;
      readonly from?: PlanPoint;
      readonly to?: PlanPoint;
      readonly points?: readonly PlanPoint[];
      readonly closed?: boolean;
      readonly height?: Measure;
      readonly style?: "glass" | "picket" | "cable" | "horizontal_bar" | "solid";
      readonly postSpacing?: Measure;
      readonly balusterSpacing?: Measure;
      readonly handrail?: boolean;
      readonly baseOffset?: Measure;
      readonly material?: string;
      readonly id?: string;
    },
  ): string {
    const given = spec.points && spec.points.length >= 2 ? spec.points.map((p, i) => planMm(p, `Railing point ${i + 1}`)) : null;
    if (spec.closed === true && !given) throw new Error("building.railing: closed: true needs points, the corners of the loop in order");
    const poly = given ? railingPathForDrawing(given, spec.closed) : null;
    const start = poly ? poly[0]! : spec.from ? planMm(spec.from, "Railing start") : null;
    const end = poly ? railingPlacementEnd(poly) : spec.to ? planMm(spec.to, "Railing end") : null;
    if (!start || !end) {
      throw new Error("building.railing requires either { from, to } or { points } with at least 2 points");
    }
    const closed = poly !== null && railingPathClosed(poly);
    const corners = poly ? (closed ? poly.slice(0, -1) : poly) : null;
    if (corners && corners.length > RAILING_PATH_MAX_POINTS) throw new ScriptRunError(`building.railing: the path has ${corners.length} points; give at most ${RAILING_PATH_MAX_POINTS}.`);
    // A path through more than two points goes as plan geometry (a polyline placement) wherever the model server takes
    // it; an older one takes it as text in a value, which holds at most 400 characters.
    const asPolyline = corners !== null && poly!.length > 2 && hasSliceFeature(ctx, ELEMENTS_CREATE_POLYLINE_FEATURE);
    const pathText = !asPolyline && poly && poly.length > 2 ? encodeRailingPath(poly) : null;
    if (pathText !== null && pathText.length > PARAM_TEXT_DEFAULT_MAX) {
      throw new ScriptRunError(`building.railing: the model server this model is open on is an older version that takes a railing's path as text of at most ${PARAM_TEXT_DEFAULT_MAX} characters, and this path of ${corners!.length} points needs ${pathText.length}. Try again once the server is updated.`);
    }
    const heightMm = spec.height !== undefined ? mm(spec.height, "Railing height") : undefined;
    const postSpacingMm = spec.postSpacing !== undefined ? mm(spec.postSpacing, "Railing post spacing") : undefined;
    const balusterSpacingMm = spec.balusterSpacing !== undefined ? mm(spec.balusterSpacing, "Railing baluster spacing") : undefined;
    const baseOffsetMm = spec.baseOffset !== undefined ? mm(spec.baseOffset, "Railing base offset") : undefined;
    const mergedValues = {
      ...(spec.style ? { "architecture.railing_style": spec.style } : {}),
      ...(heightMm !== undefined ? { "architecture.railing_height_mm": heightMm } : {}),
      ...(postSpacingMm !== undefined ? { "architecture.post_spacing_mm": postSpacingMm } : {}),
      ...(balusterSpacingMm !== undefined ? { "architecture.baluster_spacing_mm": balusterSpacingMm } : {}),
      ...(spec.handrail !== undefined ? { "architecture.rail_handrail": spec.handrail } : {}),
      ...(baseOffsetMm !== undefined ? { "architecture.base_offset_mm": baseOffsetMm } : {}),
      ...(pathText !== null ? { [RAILING_PATH_KEY]: pathText } : {}),
      ...(spec.material ? { [MATERIAL_ID_KEY]: spec.material } : {}),
    };
    const command: CreateElement = {
      type: "create_element",
      elementId: spec.id ?? ctx.id("railing"),
      levelId: levelOf(ctx, spec.level),
      kind: "architecture.railing",
      placement: asPolyline ? { kind: "polyline", points: [...corners!], ...(closed ? { closed: true } : {}) } : { kind: "line", start, end },
      ...(heightMm !== undefined ? { size: { heightMm } } : {}),
      ...(Object.keys(mergedValues).length > 0 ? { values: mergedValues } : {}),
    };
    ctx.edit(command);
    return command.elementId;
  },
  /**
   * A section for `building.sweep` / `building.sweepAlongWall`, as plan points (`x` out from the face or path, `y`
   * up): `"cornice"` (a cove and corona hanging below its line, default 12 in. out and 12 in. tall), `"band"` (a
   * band course with a weathered top, 4 x 10 in.), `"sill"` (a sloped sill, 3 x 3 in.) or `"half_round"` (a ridge
   * cap or barrel roll centred on its line, 5 in. radius). `projection` and `height` resize it.
   */
  trimProfile(shape: TrimProfileShape, spec: { readonly projection?: Measure; readonly height?: Measure } = {}): PlanPoint[] {
    assertKnownOptions(spec, TRIM_PROFILE_OPTIONS, "trimProfile");
    if (!(TRIM_PROFILE_SHAPES as readonly string[]).includes(shape)) throw new ScriptRunError(`building.trimProfile: "${String(shape)}" isn't a profile; use ${TRIM_PROFILE_SHAPES.map((k) => `"${k}"`).join(", ")}, or give building.sweep your own section.`);
    const p = spec.projection !== undefined ? mm(spec.projection, "Profile projection") : undefined;
    const h = spec.height !== undefined ? mm(spec.height, "Profile height") : undefined;
    if ((p !== undefined && !(p > 0)) || (h !== undefined && !(h > 0))) throw new ScriptRunError("building.trimProfile: projection and height must be more than zero.");
    return trimProfileSection(shape, p, h).map(({ x, y }) => ({ x: measure("length", x, "mm"), y: measure("length", y, "mm") }));
  },
  /**
   * A profile swept along a plan path (`architecture.sweep` → `IfcCovering` MOLDING): a cornice or band course round a
   * building, a sill, a ridge cap; returns its id. `section` is one closed outline (`x` out from the path, `y` up from
   * it; `building.trimProfile` makes the usual ones). `side` is where `x` points: `"left"` of travel (default) or
   * `"right"`, or for a closed loop `"outside"` / `"inside"`. `base` is the path's height above the level. Corners are
   * mitred; `closed: true` (or the first point repeated last) runs round with no ends. The path takes up to 512 points
   * (`SWEEP_PATH_MAX_POINTS`), sent as plan geometry (a `polyline` placement), so a cornice round a ring of many corners
   * is one sweep with no joints. The section takes up to 128 corners (`SWEEP_SECTION_MAX_CORNERS`): a round bead or a
   * torus drawn with 96 to 128 corners is one section (`elements:create_long_values`; an older model server takes about
   * 30 to 40).
   */
  sweep(
    ctx: ScriptContext,
    spec: {
      readonly level: string;
      readonly points: readonly PlanPoint[];
      readonly closed?: boolean;
      readonly section: readonly PlanPoint[];
      readonly side?: "left" | "right" | "outside" | "inside";
      readonly base?: Measure;
      readonly material?: string;
      readonly mark?: string;
      readonly id?: string;
    },
  ): string {
    assertKnownOptions(spec, SWEEP_OPTIONS, "sweep");
    if (!isReadonlyArray(spec.points) || spec.points.length < 2) throw new ScriptRunError("building.sweep: give points, at least two plan points along the path.");
    if (!isReadonlyArray(spec.section) || spec.section.length < 3) throw new ScriptRunError("building.sweep: give section, at least three corners (x out from the path, y up), or use building.trimProfile.");
    let path = spec.points.map((p, i) => planMm(p, `Sweep point ${i + 1}`));
    const last = path[path.length - 1]!;
    const repeated = path.length > 2 && Math.abs(path[0]!.x - last.x) < 0.05 && Math.abs(path[0]!.y - last.y) < 0.05;
    if (spec.closed === false && repeated) throw new ScriptRunError("building.sweep: the last point is the first, which closes the loop. Remove the last point or pass closed: true.");
    const closed = spec.closed === true || repeated;
    if (closed && !repeated) path = [...path, path[0]!];
    if (closed && path.length < 4) throw new ScriptRunError("building.sweep: a closed sweep needs at least three different corners.");
    const side = spec.side ?? "left";
    if (!["left", "right", "outside", "inside"].includes(side)) throw new ScriptRunError(`building.sweep: side is "left", "right", "outside" or "inside", not "${String(side)}".`);
    if ((side === "outside" || side === "inside") && !closed) throw new ScriptRunError(`building.sweep: side "${side}" needs a closed loop; use "left" or "right" of travel for an open path.`);
    // The stored section's x is to the left of travel. A loop drawn counter-clockwise has its outside on the right.
    const ccw = closed && signedPolygonArea(path.slice(0, -1)) > 0;
    const mirror = side === "right" || (side === "outside" && ccw) || (side === "inside" && closed && !ccw);
    const section = spec.section.map((p, i) => planMm(p, `Section corner ${i + 1}`)).map((p) => (mirror ? { x: -p.x, y: p.y } : p));
    const baseMm = spec.base !== undefined ? mm(spec.base, "Sweep base") : 0;
    const corners = closed ? path.slice(0, -1) : path;
    if (corners.length > SWEEP_PATH_MAX_POINTS) throw new ScriptRunError(`building.sweep: the path has ${corners.length} points; give at most ${SWEEP_PATH_MAX_POINTS}.`);
    // A path through more than two points goes as plan geometry (a polyline placement) wherever the model server takes
    // it; an older one takes it as text in a value, which holds at most 400 characters.
    const asPolyline = path.length > 2 && hasSliceFeature(ctx, ELEMENTS_CREATE_POLYLINE_FEATURE);
    const pathText = asPolyline ? null : encodeRailingPath(path);
    if (pathText !== null && pathText.length > PARAM_TEXT_DEFAULT_MAX) {
      throw new ScriptRunError(`building.sweep: the model server this model is open on is an older version that takes a sweep's path as text of at most ${PARAM_TEXT_DEFAULT_MAX} characters, and this path of ${corners.length} points needs ${pathText.length}. Try again once the server is updated.`);
    }
    // The section travels as text in a value the sweep declares long enough for its 128 corners
    // (`elements:create_long_values`); an older model server takes 400 characters, about 30 to 40 corners.
    const sectionCorners = sweepSectionCorners(section);
    if (sectionCorners > SWEEP_SECTION_MAX_CORNERS) throw new ScriptRunError(`building.sweep: the section has ${sectionCorners} corners; give at most ${SWEEP_SECTION_MAX_CORNERS}.`);
    const sectionText = encodeRailingPath(section);
    if (sectionText.length > PARAM_TEXT_DEFAULT_MAX && !hasSliceFeature(ctx, ELEMENTS_CREATE_LONG_VALUES_FEATURE)) {
      throw new ScriptRunError(`building.sweep: the model server this model is open on is an older version that takes a sweep's section as text of at most ${PARAM_TEXT_DEFAULT_MAX} characters (about 30 to 40 corners), and this section of ${sectionCorners} corners needs ${sectionText.length} characters. Try again once the server is updated, or draw the section with fewer corners.`);
    }
    if (sectionText.length > SWEEP_SECTION_MAX_LENGTH) {
      throw new ScriptRunError(`building.sweep: the section's ${sectionCorners} corners take ${sectionText.length} characters as text, and a sweep's section holds at most ${SWEEP_SECTION_MAX_LENGTH}; keep every corner within 20 m of the path.`);
    }
    const command: CreateElement = {
      type: "create_element",
      elementId: spec.id ?? ctx.id("sweep"),
      levelId: levelOf(ctx, spec.level),
      kind: "architecture.sweep",
      placement: asPolyline
        ? { kind: "polyline", points: corners, ...(closed ? { closed: true } : {}) }
        : { kind: "line", start: path[0]!, end: closed ? path[path.length - 2]! : path[path.length - 1]! },
      values: {
        ...(pathText !== null ? { "architecture.sweep_path": pathText } : {}),
        "architecture.sweep_section": sectionText,
        ...(baseMm !== 0 ? { "architecture.base_offset_mm": baseMm } : {}),
        ...(spec.material ? { [MATERIAL_ID_KEY]: spec.material } : {}),
        ...(spec.mark ? { mark: spec.mark } : {}),
      },
    };
    ctx.edit(command);
    return command.elementId;
  },
  /**
   * `building.sweep` along one face of a straight wall, from its start to its end: a band course, a sill line or a
   * cornice on one facade; returns its id. `side` is the wall's face (`"left"` / `"right"` of its start → end, or
   * `"exterior"`, the face its `material.exterior_side` names). `height` is the path's height above the wall's base;
   * absent, its top (a cornice under the eave). `extend` runs it past both ends (to meet a return).
   */
  sweepAlongWall(
    ctx: ScriptContext,
    wallId: string,
    spec: {
      readonly section: readonly PlanPoint[];
      readonly side: "left" | "right" | "exterior";
      readonly height?: Measure;
      readonly extend?: Measure;
      readonly material?: string;
      readonly mark?: string;
      readonly id?: string;
    },
  ): string {
    assertKnownOptions(spec, SWEEP_ALONG_WALL_OPTIONS, "sweepAlongWall");
    const wall = ctx.model.get(wallId);
    if (!wall || wall.kind !== "wall") throw new ScriptRunError(`building.sweepAlongWall: ${wallId} is not a wall.`);
    const view = onWorking(ctx, "building.sweepAlongWall", (model) => elementPlacementOf(model.elements, wall));
    const placement = view?.placement;
    if (!view?.levelKnown || placement?.kind !== "line") throw new ScriptRunError(`building.sweepAlongWall: ${wallId} isn't a straight wall on a level the script can read; bring levels into the script (reads.levels).`);
    if (Math.abs(placement.startOffsetMm - placement.endOffsetMm) > 0.5) throw new ScriptRunError(`building.sweepAlongWall: ${wallId}'s base slopes; draw the sweep with building.sweep at the height you want.`);
    const stated = (wall.values as Readonly<Record<string, unknown>> | undefined)?.["material.exterior_side"];
    const side = spec.side === "exterior" ? stated : spec.side;
    if (side !== "left" && side !== "right") {
      throw new ScriptRunError(spec.side === "exterior"
        ? `building.sweepAlongWall: ${wallId} doesn't say which face is exterior (material.exterior_side); pass side: "left" or "right" of its start → end.`
        : `building.sweepAlongWall: side is "left", "right" or "exterior", not "${String(spec.side)}".`);
    }
    const dx = wall.end.x - wall.start.x;
    const dy = wall.end.y - wall.start.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) throw new ScriptRunError(`building.sweepAlongWall: ${wallId} has no length.`);
    const ux = dx / len;
    const uy = dy / len;
    const sign = side === "left" ? 1 : -1;
    const half = (wall.thickness / 2) * sign;
    const ext = spec.extend !== undefined ? mm(spec.extend, "Sweep extension") : 0;
    const at = (p: { x: number; y: number }, along: number) => ({ x: measure("length", p.x + ux * along - uy * half, "mm"), y: measure("length", p.y + uy * along + ux * half, "mm") });
    const heightMm = spec.height !== undefined ? mm(spec.height, "Sweep height") : wall.height;
    return building.sweep(ctx, {
      level: placement.levelId,
      points: [at(wall.start, -ext), at(wall.end, ext)],
      section: spec.section,
      side,
      base: measure("length", placement.startOffsetMm + heightMm, "mm"),
      ...(spec.material ? { material: spec.material } : {}),
      ...(spec.mark ? { mark: spec.mark } : {}),
      ...(spec.id ? { id: spec.id } : {}),
    });
  },
  /** A structural column grid line (`grid`, e.g. `1`, `A`) shown as a vertical 3D datum across every plan, RCP, and building section; returns its id. */
  grid(
    ctx: ScriptContext,
    spec: {
      readonly level: string;
      readonly from: PlanPoint;
      readonly to: PlanPoint;
      readonly label?: string;
      readonly id?: string;
    },
  ): string {
    const command: CreateElement = {
      type: "create_element",
      elementId: spec.id ?? ctx.id("grid"),
      levelId: levelOf(ctx, spec.level),
      kind: "grid",
      placement: { kind: "line", start: planMm(spec.from, "Grid start"), end: planMm(spec.to, "Grid end") },
      ...(spec.label ? { label: spec.label } : {}),
    };
    ctx.edit(command);
    return command.elementId;
  },
  /** A structural or architectural column at a plan point with fixed `height` or level-tied `topLevel`/`topOffset`, optional wide-flange or precast (`PC24X24`) `section`; returns its id. An unknown section is refused; a wide flange the catalogue lacks is given with its own dimensions (`WideFlangeSpec`). */
  column(
    ctx: ScriptContext,
    spec: {
      readonly level: string;
      readonly at: PlanPoint;
      readonly width?: Measure;
      readonly depth?: Measure;
      readonly height?: Measure;
      readonly topLevel?: string;
      readonly topOffset?: Measure;
      readonly baseOffset?: Measure;
      readonly rotationDeg?: number;
      readonly typeId?: string;
      readonly classId?: string;
      /** A catalogue designation, or a wide flange the catalogue lacks with its own published dimensions. */
      readonly section?: string | WideFlangeSpec;
      readonly grade?: string;
      readonly mark?: string;
      readonly columnMaterial?: string;
      readonly material?: string;
      /**
       * Its own plan section, one closed outer ring (an H or a cruciform), in its turned axes around `at`.
       * Its box is its width and depth (leave those out). Drawn, cut, measured and exported as that outline.
       */
      readonly outline?: readonly PlanPoint[];
      /** One void strictly inside the outline, in the same section coordinates. */
      readonly sectionHole?: readonly PlanPoint[];
      readonly values?: Readonly<Record<string, number | string | boolean>>;
      readonly id?: string;
    },
  ): string {
    const tube = typeof spec.section === "string" ? parseHssDesignation(spec.section) : null;
    if (tube) {
      if (tube.shape !== "HSS_RECT") throw new ScriptRunError("building.column: a tube must be square or rectangular.");
      if (spec.classId !== undefined && spec.classId !== "struct.column_steel") throw new ScriptRunError("building.column: a tube needs class struct.column_steel.");
      if (spec.width !== undefined || spec.depth !== undefined || spec.outline !== undefined || spec.values?.[SECTION_DEFINITION_KEY] !== undefined) throw new ScriptRunError("building.column: the tube sets its own dimensions. Leave width, depth, outline and section definition out.");
    }
    const given = !tube && spec.section !== undefined ? memberSection(ctx, spec.section, "column", spec) : null;
    const sec = given?.section ?? null;
    if (spec.sectionHole && !spec.outline) throw new ScriptRunError("building.column: a sectionHole requires its outer outline.");
    if (spec.outline && (spec.width !== undefined || spec.depth !== undefined)) throw new ScriptRunError("building.column: an outline sets the column's width and depth; leave width and depth out.");
    checkPrecastSize(ctx, sec, spec);
    const precast = isPrecastSection(sec) ? sec : null;
    const box = tube ? { width: measure("length", tube.bf, "in"), depth: measure("length", tube.d, "in") } : sectionBox(given);
    const designation = tube?.designation ?? sec?.id;
    const size = sizeMm({
      width: spec.width ?? box?.width,
      depth: spec.depth ?? box?.depth,
      height: spec.height,
    });
    const material = spec.material ?? (precast ? STRUCTURAL_MATERIAL.precastConcrete : undefined);
    const mergedValues =
      material || spec.values || designation || spec.grade || spec.mark
        ? {
            ...(spec.values ?? {}),
            ...(material ? { [MATERIAL_ID_KEY]: material } : {}),
            ...(designation ? { "struct.section": designation } : {}),
            ...(given?.definition !== undefined ? { [SECTION_DEFINITION_KEY]: given.definition } : {}),
            ...(spec.grade ? { "struct.grade": spec.grade } : {}),
            ...(spec.mark ? { mark: spec.mark } : {}),
          }
        : undefined;
    const command: CreateElement = {
      type: "create_element",
      elementId: spec.id ?? ctx.id("col"),
      levelId: levelOf(ctx, spec.level),
      kind: "column",
      placement: {
        kind: "point",
        position: planMm(spec.at, "Column point"),
        ...(spec.rotationDeg !== undefined ? { rotationDeg: spec.rotationDeg } : {}),
      },
      ...(spec.classId ? { classId: spec.classId } : designation ? { classId: precast ? "struct.column_precast" : "struct.column_steel" } : {}),
      ...(spec.typeId ? { typeId: spec.typeId } : {}),
      ...(spec.columnMaterial ? { material: spec.columnMaterial } : designation ? { material: precast ? "concrete" : "steel" } : {}),
      ...(size ? { size } : {}),
      ...(spec.topLevel ? { topLevelId: levelOf(ctx, spec.topLevel, "The top level") } : {}),
      ...(spec.topOffset ? { topOffsetMm: mm(spec.topOffset, "Top offset") } : {}),
      ...(spec.baseOffset ? { baseOffsetMm: mm(spec.baseOffset, "Base offset") } : {}),
      ...(spec.outline ? { sectionOutline: spec.outline.map((q, i) => planMm(q, `Column outline corner ${i + 1}`)) } : {}),
      ...(spec.sectionHole ? { sectionHole: spec.sectionHole.map((q, i) => planMm(q, `Column void corner ${i + 1}`)) } : {}),
      ...(mergedValues ? { values: mergedValues } : {}),
    };
    ctx.edit(command);
    return command.elementId;
  },
  /**
   * Spread the returned outline and sectionHole into a beam or column. Square
   * corners model the stated wall without inferring a design thickness or mass.
   */
  hollowRectangle(
    _ctx: ScriptContext,
    spec: { readonly for: "beam" | "column"; readonly width: Measure; readonly depth: Measure; readonly wall: Measure },
  ): { readonly outline: readonly PlanPoint[]; readonly sectionHole: readonly PlanPoint[] } {
    if (spec.for !== "beam" && spec.for !== "column") throw new ScriptRunError("building.hollowRectangle: choose a beam or column.");
    const profile = hollowRectangleSection({
      widthMm: mm(spec.width, "Tube width"),
      depthMm: mm(spec.depth, "Tube depth"),
      wallMm: mm(spec.wall, "Tube wall"),
      verticalDatum: spec.for === "beam" ? "top" : "center",
    });
    if (!profile) throw new ScriptRunError("building.hollowRectangle: use positive dimensions with a wall less than half the smaller outside dimension.");
    const point = ({ x, y }: { x: number; y: number }): PlanPoint => ({ x: measure("length", x, "mm"), y: measure("length", y, "mm") });
    return { outline: profile.outline.map(point), sectionHole: profile.sectionHole.map(point) };
  },
  /** Declare contact over a column's entire head. Neither member is moved or cut. */
  columnHeadContact(ctx: ScriptContext, spec: { readonly columnId: string; readonly targetId: string; readonly clearance?: Measure; readonly id?: string }): string {
    const id = (spec.id ?? ctx.id("contact")).trim();
    ctx.edit({
      type: "struct.create_column_head_contact", id, columnId: spec.columnId, targetId: spec.targetId,
      ...(spec.clearance !== undefined && { clearanceMm: mm(spec.clearance, "Column head clearance") }),
    } as unknown as Command);
    return id;
  },
  /** A structural beam from `from` to `to` (top aligned to `level` + optional `baseOffset`), with optional rectangular `width`/`depth`, AISC `section` or precast concrete `section` (`12DT30`, field-topped `12DT34+3`, `IT32/20`, `L32/20`, `RB36/24`, `SP72/8`; a double tee's `width` is its flange width), `grade`, `elasticModulus` (E), `camber`, and `mark`; returns its id. An unknown section is refused; a wide flange the catalogue lacks is given with its own dimensions (`WideFlangeSpec`). A sloped beam (a parking ramp's double tee): `startOffset` and `endOffset`, each end's top above the level (ends plumb, depth vertical, at most 45°). Its own section (an angle, a lintel, an I from a file): `outline`, across its line (x to its left looking from `from` to `to`, y up, its top placed on the line); it sets the width and depth. */
  beam(
    ctx: ScriptContext,
    spec: {
      readonly level: string;
      readonly from: PlanPoint;
      readonly to: PlanPoint;
      readonly width?: Measure;
      readonly depth?: Measure;
      /** A catalogue designation, or a wide flange the catalogue lacks with its own published dimensions. */
      readonly section?: string | WideFlangeSpec;
      readonly grade?: string;
      readonly elasticModulus?: Measure;
      readonly camber?: Measure;
      readonly mark?: string;
      readonly baseOffset?: Measure;
      /** A sloped beam: its start's top above the level (the same as `baseOffset`; give one or the other). */
      readonly startOffset?: Measure;
      /** A sloped beam: its end's top above the level. Absent: level with the start. */
      readonly endOffset?: Measure;
      /** A precast beam's blockouts (a double tee's flange cut round a column at a tee joint); see `building.setBeamBlockouts`. */
      readonly blockouts?: readonly BeamBlockout[];
      readonly typeId?: string;
      readonly classId?: string;
      readonly material?: string;
      /**
       * Its own section, one closed outer ring, across its line: `x` to its left looking from `from` to
       * `to`, `y` up. Its top is placed on the line, at whatever height it was drawn (top at 0 is usual). Its box is its width and depth (leave those out).
       * Drawn, cut, measured and exported as that outline.
       */
      readonly outline?: readonly PlanPoint[];
      /** One void strictly inside the outline, in the same section coordinates. */
      readonly sectionHole?: readonly PlanPoint[];
      /** Its section's name as written (`L4X3X3/8`), shown in its tag and Properties when `section` names no catalogue row. */
      readonly label?: string;
      readonly values?: Readonly<Record<string, number | string | boolean>>;
      readonly id?: string;
    },
  ): string {
    if (spec.sectionHole && !spec.outline) throw new ScriptRunError("building.beam: a sectionHole requires its outer outline.");
    if (spec.outline && (spec.width !== undefined || spec.depth !== undefined)) throw new ScriptRunError("building.beam: an outline sets the beam's width and depth; leave width and depth out.");
    if (spec.values?.["struct.flange_width"] !== undefined) throw new ScriptRunError("building.beam: set a double tee's flange width with width and section so its dimensions can be checked.");
    if (spec.values?.[BLOCKOUTS_KEY] !== undefined) throw new ScriptRunError("building.beam: give a precast beam's blockouts as blockouts so they can be checked against it.");
    const given = spec.section !== undefined ? memberSection(ctx, spec.section, "beam", spec) : null;
    const sec = given?.section ?? null;
    const precast = checkPrecastSize(ctx, sec, spec);
    // A double tee at other than its nominal width keeps the width as its flange width.
    const flangeWidthMm = precast && precast.family === "double_tee" && precast !== sec ? mm(measure("length", qtyIn(precast.width, "mm"), "mm"), "Flange width") : undefined;
    const material = spec.material ?? (precast ? STRUCTURAL_MATERIAL.precastConcrete : undefined);
    if (spec.baseOffset !== undefined && spec.startOffset !== undefined) throw new Error("Give the beam's start height as baseOffset or startOffset, not both.");
    const startOffset = spec.startOffset ?? spec.baseOffset;
    const startOffsetMm = startOffset !== undefined ? mm(startOffset, "Beam start offset") : undefined;
    const endOffsetMm = spec.endOffset !== undefined ? mm(spec.endOffset, "Beam end offset") : undefined;
    let blockouts: string | undefined;
    if (spec.blockouts !== undefined && spec.blockouts.length > 0) {
      if (spec.outline) throw new ScriptRunError("building.beam: only a catalogue precast beam takes blockouts. Leave outline out.");
      const from = planMm(spec.from, "Beam start");
      const to = planMm(spec.to, "Beam end");
      blockouts = encodedBlockouts(ctx, "building.beam", precast, Math.hypot(to.x - from.x, to.y - from.y), spec.blockouts, spec.mark?.trim() || "the beam");
    }
    const mergedValues =
      material || spec.values || sec || spec.grade || spec.elasticModulus || spec.camber || spec.mark
        ? {
            ...(spec.values ?? {}),
            ...(material ? { [MATERIAL_ID_KEY]: material } : {}),
            ...(sec ? { "struct.section": sec.id } : {}),
            ...(given?.definition !== undefined ? { [SECTION_DEFINITION_KEY]: given.definition } : {}),
            ...(flangeWidthMm !== undefined ? { "struct.flange_width": flangeWidthMm } : {}),
            ...(spec.grade ? { "struct.grade": spec.grade } : {}),
            ...(spec.elasticModulus ? { "struct.elastic_modulus": ksi(spec.elasticModulus, "Elastic modulus (E)") } : {}),
            ...(spec.camber ? quantityValues("struct.camber", mm(spec.camber, "Beam camber"), "mm") : {}),
            ...(spec.mark ? { mark: spec.mark } : {}),
            ...(blockouts !== undefined ? { [BLOCKOUTS_KEY]: blockouts } : {}),
          }
        : undefined;
    const box = sectionBox(given && precast ? { section: precast } : given);
    const width = spec.width ?? box?.width;
    const depth = spec.depth ?? box?.depth;
    const size =
      width !== undefined || depth !== undefined
        ? {
            ...(width !== undefined ? { widthMm: mm(width, "Beam width") } : {}),
            ...(depth !== undefined ? { depthMm: mm(depth, "Beam depth") } : {}),
          }
        : undefined;
    const command: CreateElement = {
      type: "create_element",
      elementId: spec.id ?? ctx.id("beam"),
      levelId: levelOf(ctx, spec.level),
      kind: "beam",
      placement: { kind: "line", start: planMm(spec.from, "Beam start"), end: planMm(spec.to, "Beam end") },
      ...(spec.classId ? { classId: spec.classId } : sec ? { classId: precast ? "struct.beam_precast" : "struct.beam_steel" } : {}),
      ...(spec.typeId ? { typeId: spec.typeId } : {}),
      ...(sec ? { label: sec.id } : spec.label ? { label: spec.label } : {}),
      ...(startOffsetMm !== undefined ? { baseOffsetMm: startOffsetMm } : {}),
      ...(endOffsetMm !== undefined && endOffsetMm !== (startOffsetMm ?? 0) ? { endOffsetMm } : {}),
      ...(size && !spec.outline ? { size } : {}),
      ...(spec.outline ? { sectionOutline: spec.outline.map((q, i) => planMm(q, `Beam outline corner ${i + 1}`)) } : {}),
      ...(spec.sectionHole ? { sectionHole: spec.sectionHole.map((q, i) => planMm(q, `Beam void corner ${i + 1}`)) } : {}),
      ...(mergedValues ? { values: mergedValues } : {}),
    };
    ctx.edit(command);
    return command.elementId;
  },
  /**
   * A precast beam's blockouts, as `building.beam` and `building.setBeamBlockouts`
   * take them; `[]` when it has none. Include the beam in reads.
   * A stored list that no longer fits the beam (it was shortened past one) is
   * refused in words: set them again.
   */
  beamBlockouts(ctx: ScriptContext, beamId: string): BeamBlockout[] {
    const { el, sec, lengthMm, name } = precastBeam(ctx, "building.beamBlockouts", beamId);
    const value = el.values?.[BLOCKOUTS_KEY];
    if (value === undefined) return [];
    const list = parseBlockouts(value);
    const problem = !list ? "its stored blockouts aren't a list of blockouts" : sec ? blockoutsProblem(sec, lengthMm, list, onWorkingIfAny(ctx, unitSystemOf), name) : "it has no precast section";
    if (!list || problem) throw new ScriptRunError(`building.beamBlockouts: ${name}'s blockouts no longer fit it (${problem}), so it is drawn whole. Set them again with building.setBeamBlockouts.`);
    return list.map((b) => ({ along: measure("length", b.alongMm, "mm"), side: b.side, length: measure("length", b.lengthMm, "mm"), depth: measure("length", b.depthMm, "mm") }));
  },
  /**
   * Replace a precast beam's blockouts, or clear them with `[]` or null.
   * Each is a rectangular cut down through the whole section from one side
   * face: `along` the beam from its start to the blockout's centre, `length`
   * along it, `depth` in from that side's outermost face (a double tee's
   * flange edge), `side` "left" or "right" looking from its start to its end.
   * A column rising through the joint between two double tees: block out each
   * tee's flange round it and the structure check reads no clash. Refused in
   * words: one that falls outside the beam, cuts a stem (or the web) away
   * entirely or cuts the beam through, two overlapping on one side, more than 6.
   */
  setBeamBlockouts(ctx: ScriptContext, beamId: string, blockouts: readonly BeamBlockout[] | null): void {
    const { sec, lengthMm, name } = precastBeam(ctx, "building.setBeamBlockouts", beamId);
    const value = blockouts === null || (Array.isArray(blockouts) && blockouts.length === 0) ? null : encodedBlockouts(ctx, "building.setBeamBlockouts", sec, lengthMm, blockouts, name);
    ctx.edit({ type: "set_element_values", elementIds: [beamId], values: { [BLOCKOUTS_KEY]: value } });
  },
  /**
   * Set what steel beams print on a framing plan, each value the member's own and none calculated: `reactionStart` and
   * `reactionEnd` in kips (a number you know, from your own check or a verified analysis; null clears it, unknown is not
   * zero), `reactionSource` (where they came from, kept in the model and never printed), `studs` (a whole number above
   * zero, or null), `gradeNote` (typed text such as "65 KSI", not the engineering grade), `startConnection` and
   * `endConnection` ("moment" draws the filled triangle at that end; "shear" or null draws none), and `tosReference`
   * (the id of the reference TOS the beam is measured from, for a beam on a boundary between regions). Only the keys
   * you give change. Values another peer cannot store are refused in words by the kernel.
   */
  annotateBeam(ctx: ScriptContext, beamIds: string | readonly string[], spec: BeamAnnotationSpec): void {
    const ids = typeof beamIds === "string" ? [beamIds] : [...beamIds];
    if (ids.length === 0) throw new ScriptRunError("building.annotateBeam: name the beams to annotate.");
    for (const id of ids) {
      const el = ctx.model.find(id);
      if (el && el.kind !== "beam") throw new ScriptRunError(`building.annotateBeam: ${id} is a ${el.kind.replace(/_/g, " ")}, not a beam.`);
    }
    assertKnownOptions(spec, BEAM_ANNOTATION_OPTIONS, "annotateBeam");
    const values: Record<string, string | number | null> = {};
    const kips = (v: number | null | undefined, key: string, what: string) => {
      if (v === undefined) return;
      if (v !== null && (!Number.isFinite(v) || v < 0)) throw new ScriptRunError(`building.annotateBeam: ${what} is a number of kips, zero or more, or null when it is not known.`);
      values[key] = v === null ? null : Math.round(v * N_PER_KIP * 1000) / 1000;
    };
    kips(spec.reactionStart, "struct.reaction_start", "reactionStart");
    kips(spec.reactionEnd, "struct.reaction_end", "reactionEnd");
    if (spec.reactionSource !== undefined) values["struct.reaction_source"] = spec.reactionSource === null || spec.reactionSource.trim() === "" ? null : spec.reactionSource.trim();
    if (spec.studs !== undefined) {
      if (spec.studs !== null && (!Number.isInteger(spec.studs) || spec.studs <= 0)) throw new ScriptRunError("building.annotateBeam: studs is a whole number above zero, or null when unspecified.");
      values["struct.stud_count"] = spec.studs;
    }
    if (spec.gradeNote !== undefined) values["struct.grade_note"] = spec.gradeNote === null || spec.gradeNote.trim() === "" ? null : spec.gradeNote.trim();
    for (const [key, v, what] of [["struct.connection_start", spec.startConnection, "startConnection"], ["struct.connection_end", spec.endConnection, "endConnection"]] as const) {
      if (v === undefined) continue;
      if (v !== null && v !== "moment" && v !== "shear") throw new ScriptRunError(`building.annotateBeam: ${what} is "moment", "shear" or null.`);
      values[key] = v;
    }
    if (spec.tosReference !== undefined) values["struct.tos_reference"] = spec.tosReference === null || spec.tosReference.trim() === "" ? null : spec.tosReference.trim();
    if (Object.keys(values).length === 0) throw new ScriptRunError("building.annotateBeam: give at least one of reactionStart, reactionEnd, reactionSource, studs, gradeNote, startConnection, endConnection, tosReference.");
    editElementValues(ctx, ids, values);
  },
  /**
   * Set what steel columns print on a framing plan, each value typed by you: `footing` (the id of the footing the
   * annotation reads, for a column over two footings; null goes back to the one directly under it), `basePlate` (a mark
   * such as "BP1"), `basePlateSize`, `note` (a foundation note) and `gradeNote` (such as "65 KSI"). The footing's mark,
   * size and top of footing are read off the footing each time, never copied. A null or empty value clears it.
   */
  annotateColumn(ctx: ScriptContext, columnIds: string | readonly string[], spec: ColumnAnnotationSpec): void {
    const ids = typeof columnIds === "string" ? [columnIds] : [...columnIds];
    if (ids.length === 0) throw new ScriptRunError("building.annotateColumn: name the columns to annotate.");
    for (const id of ids) {
      const el = ctx.model.find(id);
      if (el && el.kind !== "column") throw new ScriptRunError(`building.annotateColumn: ${id} is a ${el.kind.replace(/_/g, " ")}, not a column.`);
    }
    assertKnownOptions(spec, COLUMN_ANNOTATION_OPTIONS, "annotateColumn");
    const values: Record<string, string | null> = {};
    const text = (v: string | null | undefined, key: string) => {
      if (v !== undefined) values[key] = v === null || v.trim() === "" ? null : v.trim();
    };
    text(spec.footing, "struct.footing");
    text(spec.basePlate, "struct.base_plate");
    text(spec.basePlateSize, "struct.base_plate_size");
    text(spec.note, "struct.base_note");
    text(spec.gradeNote, "struct.grade_note");
    if (Object.keys(values).length === 0) throw new ScriptRunError("building.annotateColumn: give at least one of footing, basePlate, basePlateSize, note, gradeNote.");
    editElementValues(ctx, ids, values);
  },
  /**
   * Re-section columns or beams in place (`section`: `PC24X36`, `W8X31`, `IT42/24`, `12DT34`): each is redrawn from
   * the catalogue in the same edit (a precast member's box, a steel member's flange width by depth, a beam's section
   * name) and keeps its id, placement, mark, phase and construction stage. An unknown section, a beam section on a
   * column, or steel on a precast member (or precast on a steel one) is refused in words listing what it can take.
   * A double tee keeps its flange width when given another tee, or takes `width`; any other section drops it.
   * A wide flange the catalogue lacks is given with its own published dimensions (`WideFlangeSpec`).
   */
  setSection(ctx: ScriptContext, memberIds: string | readonly string[], section: string | WideFlangeSpec, opts: { readonly width?: Measure } = {}): void {
    const ids = typeof memberIds === "string" ? [memberIds] : [...memberIds];
    if (ids.length === 0) throw new ScriptRunError("building.setSection: name the columns or beams to re-section.");
    const own = typeof section === "object" && section !== null ? ownWideFlange(ctx, "setSection", section) : null;
    const tube = typeof section === "string" ? parseHssDesignation(section) : null;
    const sec = own ? own.section : typeof section === "string" ? memberSectionById(section) : null;
    for (const id of ids) {
      const el = ctx.model.find(id);
      if (el && el.kind !== "column" && el.kind !== "beam") throw new ScriptRunError(`building.setSection: ${id} is a ${el.kind.replace(/_/g, " ")}, not a column or beam.`);
      const member = el?.kind === "beam" || el?.kind === "column" ? el.kind : isPrecastSection(sec) ? sec.member : "column";
      if (own && el?.classId === `struct.${member}_precast`) throw new ScriptRunError(`building.setSection: ${id} is a precast concrete ${member}, and ${own.section.id} is a steel section.`);
      if (tube && (tube.shape !== "HSS_RECT" || member !== "column" || (el?.classId && el.classId !== "struct.column_steel"))) throw new ScriptRunError(`building.setSection: ${id}: a square or rectangular tube needs a steel column.`);
      const problem = own || tube ? null : typeof section === "string" ? sectionProblem(section, member) : `the section must be a designation such as "PC24X36" or "W16X26"`;
      if (problem) throw new ScriptRunError(`building.setSection: ${id}: ${problem}`);
    }
    const designation = tube?.designation ?? sec?.id;
    if (!designation) throw new ScriptRunError(`building.setSection: "${section}" isn't a section in the Structural catalogue.`);
    const tee = isPrecastSection(sec) && sec.family === "double_tee";
    if (opts.width !== undefined && !tee) throw new ScriptRunError(`building.setSection: ${designation} isn't a double tee, so it takes no flange width; leave width out.`);
    editElementValues(ctx, ids, {
      "struct.section": designation,
      // Dimensions of its own go in with the name; a catalogue section drops any it had.
      [SECTION_DEFINITION_KEY]: own ? own.definition : null,
      ...(opts.width !== undefined ? { "struct.flange_width": mm(opts.width, "Flange width") } : tee ? {} : { "struct.flange_width": null }),
    });
  },
  /** Straight reinforcing bars along X and Y, without sizing, cover or development checks. */
  rebarMat(ctx: ScriptContext, spec: RebarMatSpec & { readonly level: string }): string[] {
    assertKnownOptions(spec, MAT_KEYS, "rebarMat");
    const bars = straightBarMat(levelOf(ctx, spec.level), spec, () => ctx.id("rebar"));
    for (const bar of bars) ctx.edit(bar);
    return bars.map(bar => bar.elementId);
  },
  /** A concrete pad footing (`struct.footing_pad`) centered at `at` below `level` (plus optional `baseOffset`); returns its id. */
  footing(
    ctx: ScriptContext,
    spec: {
      readonly level: string;
      readonly at: PlanPoint;
      /** The rectangle's width; with `outline` it is not needed (the footing's size is the outline's bounding box). */
      readonly width?: Measure;
      readonly depth?: Measure;
      /** A simple polygon footprint (concave allowed) as corners relative to `at`, in the footing's frame, before `rotationDeg`. */
      readonly outline?: readonly PlanPoint[];
      readonly thickness?: Measure;
      readonly rotationDeg?: number;
      readonly baseOffset?: Measure;
      readonly mark?: string;
      readonly label?: string;
      readonly typeId?: string;
      readonly classId?: string;
      readonly material?: string;
      readonly values?: Readonly<Record<string, number | string | boolean>>;
      readonly id?: string;
    },
  ): string {
    let outlineValue: string | undefined;
    let size: ElementSize | undefined;
    if (spec.outline) {
      if (spec.width !== undefined || spec.depth !== undefined) throw new Error("A footing with an outline takes its size from the outline. Leave width and depth out.");
      const corners = spec.outline.map((p, i) => ({ x: mm(p.x, `Footing outline corner ${i + 1} x`), y: mm(p.y, `Footing outline corner ${i + 1} y`) }));
      const problem = outlineProblem(corners);
      if (problem) throw new Error(`This footing outline can't be used: ${problem}. Give 3 or more corners of a simple polygon (no crossing edges, no repeated corners, some area).`);
      outlineValue = outlineText(corners);
      const xs = corners.map((c) => c.x);
      const ys = corners.map((c) => c.y);
      size = { widthMm: Math.max(...xs) - Math.min(...xs), depthMm: Math.max(...ys) - Math.min(...ys) };
    } else {
      if (spec.width === undefined) throw new Error("A footing needs a width, or an outline of corners.");
      size = sizeMm({ width: spec.width, depth: spec.depth ?? spec.width });
    }
    const mergedValues =
      spec.material || spec.values || spec.thickness || spec.mark || outlineValue
        ? {
            ...(spec.values ?? {}),
            ...(outlineValue ? { [FOOTING_OUTLINE_KEY]: outlineValue } : {}),
            ...(spec.material ? { [MATERIAL_ID_KEY]: spec.material } : {}),
            ...(spec.thickness ? { "struct.footing_thickness_mm": mm(spec.thickness, "Footing thickness") } : {}),
            ...(spec.mark ? { mark: spec.mark } : {}),
          }
        : undefined;
    const command: CreateElement = {
      type: "create_element",
      elementId: spec.id ?? ctx.id("ftg"),
      levelId: levelOf(ctx, spec.level),
      kind: "component",
      category: "footing",
      classId: spec.classId ?? "struct.footing_pad",
      placement: {
        kind: "point",
        position: planMm(spec.at, "Footing point"),
        ...(spec.rotationDeg !== undefined ? { rotationDeg: spec.rotationDeg } : {}),
      },
      ...(spec.typeId ? { typeId: spec.typeId } : {}),
      ...(spec.label ? { label: spec.label } : {}),
      ...(spec.baseOffset ? { baseOffsetMm: mm(spec.baseOffset, "Footing offset") } : {}),
      ...(size ? { size } : {}),
      ...(mergedValues ? { values: mergedValues } : {}),
    };
    ctx.edit(command);
    return command.elementId;
  },
  /**
   * Join two or more footings into one whose footprint is the exact union of theirs (concave and L shapes kept, never a bounding
   * rectangle). An explicit operation: nothing is merged because footings overlap. Tops, bottoms and thickness must match within
   * `tolerance` (default 1 mm); a class, type or material difference refuses unless `onConflict: "keepSurvivor"`; tags or
   * dimensions on a footing that goes away refuse unless `annotations: "drop"`. The survivor (the first, or `survivor`) keeps its
   * id, mark, tags and the columns that bear on it; the others are deleted and their marks recorded in `struct.footing_joined_from`.
   * Returns the survivor's id, the absorbed ids, the exact area and the concrete volume counted once.
   */
  /** A foundation construction type (pad, continuous, pedestal or pier): its mark, size and reinforcement as typed. One schedule row per type; footings that name it print its mark. Returns its id and mark. */
  foundationType(ctx: ScriptContext, spec: FoundationTypeSpec): { readonly id: string; readonly mark: string } {
    return foundationTypeImpl(ctx, spec);
  },
  /** Assigns a foundation type to footings, pedestals or piers. Geometry is not changed. */
  assignFoundationType(ctx: ScriptContext, elementIds: string | readonly string[], typeId: string): void {
    assignFoundationTypeImpl(ctx, elementIds, typeId);
  },
  /** A copy of a foundation type under the next alternate mark (F5.0 to F5.0A). */
  duplicateFoundationType(ctx: ScriptContext, typeId: string): { readonly id: string; readonly mark: string } {
    return duplicateFoundationTypeImpl(ctx, typeId);
  },
  /** Renames a foundation type's mark; its tags follow. */
  renameFoundationType(ctx: ScriptContext, typeId: string, mark: string): void {
    renameFoundationTypeImpl(ctx, typeId, mark);
  },
  /** Preview of the types an older model would get from its untyped footings and piers. Changes nothing. */
  previewFoundationTypes(ctx: ScriptContext) {
    return previewFoundationTypesImpl(ctx);
  },
  joinFootings(ctx: ScriptContext, spec: JoinFootingsSpec): JoinFootingsResult {
    return joinFootingsImpl(ctx, spec);
  },
  /**
   * Link a strip footing to the pad footings it runs into (`struct.footing_butts_to`): an explicit, reversible
   * association, not a merge. Each footing keeps its own id, type, mark, tags and schedule row; the strip's body and
   * concrete leave out the part under each pad (counted once, in the pad) and keep any part deeper than the pad's
   * bottom. Editing a pad moves the strip's end. Tops must match within `tolerance` (default 1 mm, at most 50 mm);
   * outlines must be convex and not stepped; no chains. States nothing about structural continuity. Returns the strip,
   * every pad it now butts to, and its own area and concrete after the pads are taken out.
   */
  buttFooting(ctx: ScriptContext, spec: ButtFootingSpec): ButtFootingResult {
    return buttFootingImpl(ctx, spec);
  },
  /** Release a strip footing from some or all of the pads it butts to; it is drawn and counted whole again. */
  unbuttFooting(ctx: ScriptContext, spec: UnbuttFootingSpec): UnbuttFootingResult {
    return unbuttFootingImpl(ctx, spec);
  },
  /** A round pile (`struct.pile`) of `diameter`, its top at `level` (plus optional `baseOffset`), running down by `length`; returns its id. */
  pile(
    ctx: ScriptContext,
    spec: {
      readonly level: string;
      readonly at: PlanPoint;
      readonly diameter: Measure;
      readonly length?: Measure;
      readonly baseOffset?: Measure;
      readonly mark?: string;
      readonly label?: string;
      readonly typeId?: string;
      readonly material?: string;
      readonly values?: Readonly<Record<string, number | string | boolean>>;
      readonly id?: string;
    },
  ): string {
    const diameterMm = mm(spec.diameter, "Pile diameter");
    if (!(diameterMm > 0)) throw new Error("Pile diameter must be more than zero. Give the pile's width across, for example units.in(16).");
    const lengthMm = spec.length !== undefined ? mm(spec.length, "Pile length") : undefined;
    const stated = lengthMm ?? spec.values?.["struct.pile_length_mm"];
    const type = stated === undefined && spec.typeId ? ctx.model.get(spec.typeId) : undefined;
    const effective = stated ?? (type?.kind === "element_type" ? type.values?.["struct.pile_length_mm"] : undefined);
    if (typeof effective !== "number" || !Number.isFinite(effective) || effective <= 0) {
      throw new Error("Pile length must be more than zero. Give the length from its top to its tip, for example units.ft(30), or set it on the pile type.");
    }
    const mergedValues =
      spec.material || spec.values || lengthMm !== undefined || spec.mark
        ? {
            ...(spec.values ?? {}),
            ...(spec.material ? { [MATERIAL_ID_KEY]: spec.material } : {}),
            ...(lengthMm !== undefined ? { "struct.pile_length_mm": lengthMm } : {}),
            ...(spec.mark ? { mark: spec.mark } : {}),
          }
        : undefined;
    const command: CreateElement = {
      type: "create_element",
      elementId: spec.id ?? ctx.id("pile"),
      levelId: levelOf(ctx, spec.level),
      kind: "component",
      category: "pile",
      classId: "struct.pile",
      placement: { kind: "point", position: planMm(spec.at, "Pile point") },
      ...(spec.typeId ? { typeId: spec.typeId } : {}),
      ...(spec.label ? { label: spec.label } : {}),
      ...(spec.baseOffset ? { baseOffsetMm: mm(spec.baseOffset, "Pile offset") } : {}),
      size: { widthMm: diameterMm, depthMm: diameterMm },
      ...(mergedValues ? { values: mergedValues } : {}),
    };
    ctx.edit(command);
    return command.elementId;
  },
  /**
   * A concrete foundation pedestal or pier (`struct.pedestal`) centred at `at` on `level`: `width` by `depth` (turned
   * by `rotationDeg`) or, with `shape: "round"`, a circle of `width` as diameter. Its bottom is at `level` plus
   * `baseOffset` (the top of the footing it stands on) and it rises by `height`; returns its id. A pedestal is not a
   * footing and not a superstructure column: footing and column schedules leave it out, and a column whose base meets
   * its top bears on it, its load passing on to the footing under it.
   */
  pedestal(
    ctx: ScriptContext,
    spec: {
      readonly level: string;
      readonly at: PlanPoint;
      readonly width: Measure;
      readonly depth?: Measure;
      readonly height: Measure;
      readonly shape?: "rectangular" | "round";
      readonly rotationDeg?: number;
      readonly baseOffset?: Measure;
      readonly mark?: string;
      readonly label?: string;
      readonly typeId?: string;
      readonly material?: string;
      readonly values?: Readonly<Record<string, number | string | boolean>>;
      readonly id?: string;
    },
  ): string {
    const widthMm = mm(spec.width, "Pedestal width");
    const heightMm = mm(spec.height, "Pedestal height");
    if (!(widthMm > 0)) throw new Error("Pedestal width must be more than zero. Give the width across, for example units.in(24).");
    if (!(heightMm > 0)) throw new Error("Pedestal height must be more than zero. Give the height from its bottom to its top, for example units.in(30).");
    if (spec.shape !== undefined && spec.shape !== "rectangular" && spec.shape !== "round") throw new Error('Pedestal shape must be "rectangular" or "round".');
    const round = spec.shape === "round";
    if (round && spec.depth !== undefined && Math.abs(mm(spec.depth, "Pedestal depth") - widthMm) > 0.05) throw new Error("A round pedestal takes its width as its diameter. Leave depth out, or make it the same.");
    const depthMm = round || spec.depth === undefined ? widthMm : mm(spec.depth, "Pedestal depth");
    if (!(depthMm > 0)) throw new Error("Pedestal depth must be more than zero. Give the depth across, for example units.in(24).");
    const command: CreateElement = {
      type: "create_element",
      elementId: spec.id ?? ctx.id("ped"),
      levelId: levelOf(ctx, spec.level),
      kind: "component",
      category: "pedestal",
      classId: "struct.pedestal",
      placement: { kind: "point", position: planMm(spec.at, "Pedestal point"), ...(spec.rotationDeg !== undefined && !round ? { rotationDeg: spec.rotationDeg } : {}) },
      ...(spec.typeId ? { typeId: spec.typeId } : {}),
      ...(spec.label ? { label: spec.label } : {}),
      ...(spec.baseOffset ? { baseOffsetMm: mm(spec.baseOffset, "Pedestal offset") } : {}),
      size: { widthMm, depthMm },
      values: {
        ...(spec.values ?? {}),
        ...(spec.material ? { [MATERIAL_ID_KEY]: spec.material } : {}),
        ...(spec.mark ? { mark: spec.mark } : {}),
        "struct.pedestal_height_mm": heightMm,
        ...(round ? { "struct.pedestal_shape": "round" } : {}),
      },
    };
    ctx.edit(command);
    return command.elementId;
  },
  /**
   * A piece of furniture or casework: a box `width` by `depth` centred at `at` on `level`, `height` tall from
   * `baseOffset` above the floor (an upper cabinet starts above it); returns its id. Without `height` it is drawn
   * at its category's usual height (furniture 760 mm, casework 900 mm).
   */
  furniture(
    ctx: ScriptContext,
    spec: {
      readonly level: string;
      readonly at: PlanPoint;
      readonly width: Measure;
      readonly depth?: Measure;
      readonly height?: Measure;
      readonly baseOffset?: Measure;
      readonly category?: "furniture" | "casework";
      readonly rotationDeg?: number;
      readonly label?: string;
      readonly typeId?: string;
      readonly values?: Readonly<Record<string, number | string | boolean>>;
      readonly id?: string;
    },
  ): string {
    const size = sizeMm({ width: spec.width, depth: spec.depth ?? spec.width, height: spec.height });
    const command: CreateElement = {
      type: "create_element",
      elementId: spec.id ?? ctx.id(spec.category === "casework" ? "case" : "furn"),
      levelId: levelOf(ctx, spec.level),
      kind: "component",
      category: spec.category ?? "furniture",
      placement: {
        kind: "point",
        position: planMm(spec.at, "Furniture point"),
        ...(spec.rotationDeg !== undefined ? { rotationDeg: spec.rotationDeg } : {}),
      },
      ...(spec.typeId ? { typeId: spec.typeId } : {}),
      ...(spec.label ? { label: spec.label } : {}),
      ...(spec.baseOffset ? { baseOffsetMm: mm(spec.baseOffset, "Furniture base offset") } : {}),
      ...(size ? { size } : {}),
      ...(spec.values ? { values: spec.values } : {}),
    };
    ctx.edit(command);
    return command.elementId;
  },
  /**
   * Set a piece of furniture's or casework's own height, from its base; its base and plan box stay. Reads the
   * piece from the working model (bring `component` in `reads.kinds`).
   */
  setFurnitureHeight(ctx: ScriptContext, componentId: string, height: Measure): void {
    const heightMm = mm(height, "Furniture height");
    const placement = onWorking(ctx, "building.setFurnitureHeight", (model) => {
      const el = model.elements[componentId];
      if (el?.kind !== "component") throw new ScriptRunError(`"${componentId}" isn't a piece of furniture or casework in the script slice. Include "component" in reads.kinds.`);
      const view = elementPlacementOf(model.elements, el);
      if (!view?.levelKnown || view.placement.kind !== "point") throw new ScriptRunError(`"${componentId}" isn't on a level the script can read. Bring levels into the script (reads.levels).`);
      // A piece with no height of its own stands on its floor, as it is drawn: keep it there.
      return storedComponentHeightMm(el) === null ? { ...view.placement, offsetMm: componentBaseMm(el) } : view.placement;
    });
    ctx.edit({ type: "set_element_placement", elementId: componentId, placement, heightMm });
  },
  /** Sets an existing ceiling's thickness, up from its underside (its height stays where it is); `null` takes its own thickness away, so it is drawn 20 mm thick. */
  setCeilingThickness(ctx: ScriptContext, ceilingId: string, thickness: Measure | null): void {
    ctx.edit({ type: "edit_ceiling", ceilingId, thicknessMm: thickness === null ? null : mm(thickness, "Ceiling thickness") });
  },
  /**
   * Move the tops of existing walls: up to a level (and an offset above it, negative below), or to the
   * underside of the slab above ("structure above"), a ceiling or a roof, optionally one element's and offset;
   * the same `top` `building.walls` takes. Each wall keeps its ends, base, thickness, type, values and openings;
   * its height then follows its new top. One `set_element_placement` per wall, all in the script's one undo
   * step. Refused in words, before anything changes: an id that isn't a wall, a curved wall, and a top that
   * isn't one of those. Bring the walls (and, for a surface, the slabs, ceilings or roofs) in `reads.kinds`.
   */
  setWallTop(ctx: ScriptContext, wallIds: string | readonly string[], top: WallTop): void {
    const fields = topFields(ctx, top);
    const next: LineTop = "topSurface" in fields ? { surface: toBinding(fields.topSurface) } : { topLevelId: asElementId(fields.topLevelId), ...(fields.topOffsetMm !== undefined ? { offsetMm: fields.topOffsetMm } : {}) };
    for (const { id, line } of wallLines(ctx, "building.setWallTop", wallIds)) {
      ctx.edit({ type: "set_element_placement", elementId: id, placement: withLineTop(line, next) });
    }
  },
  /**
   * Move the bases of existing walls: on their level raised by an offset (both ends; negative: below it), or
   * on the top of the slab under them ("slab below"), optionally offset; the same `base` `building.walls`
   * takes. Each wall keeps its ends, top, thickness, type, values and openings. A wall whose top follows a
   * level or a surface keeps that top and changes height; one with a set height keeps its height, so its top
   * moves with its base. Refused in words as `setWallTop` is.
   */
  setWallBase(ctx: ScriptContext, wallIds: string | readonly string[], base: WallBase): void {
    const fields = baseFields(base);
    const next: LineBase = "baseSurface" in fields ? { surface: toBinding(fields.baseSurface) } : { offsetMm: fields.baseOffsetMm };
    for (const { id, line } of wallLines(ctx, "building.setWallBase", wallIds)) {
      ctx.edit({ type: "set_element_placement", elementId: id, placement: withLineBase(line, next) });
    }
  },
  /** A glazed architectural storefront / curtain wall from `from` to `to`; returns its id. */
  curtainWall(ctx: ScriptContext, spec: WallSpec & { readonly mullionMaterial?: string }): string {
    const { from, to, values, material, mullionMaterial, ...rest } = spec;
    return chain(ctx, "wall", {
      ...rest,
      points: [from, to],
      material: material ?? "architecture.curtain_wall_glass",
      values: {
        ...(values ?? {}),
        "architecture.wall_function": "CURTAIN",
        ...(mullionMaterial ? { "architecture.mullion_material": mullionMaterial } : {}),
      },
    }).element(1);
  },
  /** Move a wall by a plan delta, carrying joined walls and collinear slab/ceiling/roof edges unless `disjoin: true`. */
  moveWall(ctx: ScriptContext, wallId: string, delta: PlanPoint, opts?: { readonly disjoin?: boolean }): void {
    ctx.edit({ type: "move_wall", wallId, delta: planMm(delta, "Delta"), ...(opts?.disjoin ? { disjoin: true } : {}) });
  },
  /** Compares two proposed edits on the same saved input snapshot without staging either. */
  compareWallAlternatives(ctx: ScriptContext, spec: WallAlternativesSpec): WallAlternativesResult {
    return compareWallAlternatives(ctx, spec);
  },
  /** Resize about the existing centre station and sill. Give both dimensions for a round opening. */
  resizeOpening(ctx: ScriptContext, openingId: string, size: { readonly width?: Measure; readonly height?: Measure }): void {
    ctx.edit({
      type: "set_opening_size", elementIds: [openingId],
      ...(size.width !== undefined ? { widthMm: mm(size.width, "Opening width") } : {}),
      ...(size.height !== undefined ? { heightMm: mm(size.height, "Opening height") } : {}),
    });
  },
  /** Slide a hosted door or window along its host wall by a plan delta (without moving the host wall). */
  moveOpening(ctx: ScriptContext, openingId: string, delta: PlanPoint): void {
    ctx.edit({ type: "move_elements", ids: [openingId], delta: planMm(delta, "Opening delta") });
  },
  /**
   * Record the intended counterpart of a wall end. Pass null to clear that end's attachment.
   * The attachment stays with the named end: set it again after placing a wall with its start and end swapped.
   */
  setWallEndAttachment(
    ctx: ScriptContext, wallId: string, end: "start" | "end",
    target: { readonly wallId: string; readonly part: "start" | "end" | "face" } | null,
  ): void {
    ctx.edit({ type: "set_wall_end_attachment", wallId, end, target });
  },
  /**
   * Stretch or shorten one end of a straight beam to `to` in plan. The other end, the section, material, roll and both end heights
   * (offsets) stay as they are, so a sloped beam keeps its slope's offsets. This is what dragging a beam's end grip in the plan
   * does. Snapping to a column or another beam is a choice of `to`; it records no connection. Refused in words: an id that is
   * not a beam, a curved beam, and an end moved onto the other end (no length).
   */
  moveBeamEnd(ctx: ScriptContext, beamId: string, end: "start" | "end", to: PlanPoint): void {
    const target = planMm(to, "Beam end");
    const line = onWorking(ctx, "building.moveBeamEnd", (model) => {
      const el = model.elements[beamId];
      if (!el) throw new ScriptRunError(`"${beamId}" isn't in the script's model. Check the id, and include "beam" in reads.kinds.`);
      if (el.kind !== "beam") throw new ScriptRunError(`"${beamId}" is ${/^[aeiou]/.test(el.kind) ? "an" : "a"} ${el.kind.replace(/[._]/g, " ")}, not a beam; building.moveBeamEnd changes beams only.`);
      const view = elementPlacementOf(model.elements, el);
      if (!view || view.placement.kind !== "line") throw new ScriptRunError(`"${beamId}" is not a straight beam; building.moveBeamEnd changes straight beams only.`);
      if (!view.levelKnown) throw new ScriptRunError(`"${beamId}" has no level the script can read. Bring levels into the script (reads.levels).`);
      return view.placement;
    });
    const placement = withMovedLineEnd(line, end, target);
    if (typeof placement === "string") throw new ScriptRunError(`building.moveBeamEnd: ${placement}`);
    ctx.edit({ type: "set_element_placement", elementId: beamId, placement });
  },
  /**
   * Move whole beams, columns and footings by a plan delta, as dragging them in the editor does: both ends of a beam go together,
   * and levels, heights, section, material and values stay. Footings anchored to a moved column follow it. Beams and unanchored
   * footings that merely meet a moved column stay where they are: name them too to carry them. A locked element refuses the
   * whole move.
   */
  moveMembers(ctx: ScriptContext, ids: string | readonly string[], delta: PlanPoint): void {
    ctx.edit({ type: "move_elements", ids: typeof ids === "string" ? [ids] : [...ids], delta: planMm(delta, "Delta") });
  },
  /**
   * Copy beams, columns, footings and parts by a plan delta, as Copy and Paste in the editor do; returns the new ids in the order
   * given. A copy keeps its level, heights, section, material and values and starts unlocked with no mark and no IFC identity.
   * A reference or anchor between two copied elements joins their copies; one to an element left behind is dropped.
   */
  copyMembers(ctx: ScriptContext, ids: string | readonly string[], delta: PlanPoint): string[] {
    const from = typeof ids === "string" ? [ids] : [...ids];
    const newIds = from.map(() => ctx.id("copy"));
    ctx.edit({ type: "copy_elements", ids: from, newIds, delta: planMm(delta, "Delta") });
    return newIds;
  },
  /** Stretch or move one end of a wall (or any joinable line) to `to`, carrying joined ends unless `disjoin: true`. */
  moveWallEnd(ctx: ScriptContext, wallId: string, end: "start" | "end", to: PlanPoint, opts?: { readonly disjoin?: boolean }): void {
    ctx.edit({ type: "move_line_end", elementId: wallId, end, to: planMm(to, "Wall end"), ...(opts?.disjoin ? { disjoin: true } : {}) });
  },
  /**
   * Every material registered in the active add-ons (`kernel.material`), including visual and building-envelope thermal-mass properties.
   * Pass the script's `ctx` to list the model's own materials too (`rendering.defineMaterial`), after the add-ons'.
   */
  materials(ctx?: ScriptContext): readonly {
    readonly id: string;
    readonly name: string;
    readonly category?: string;
    readonly color: string;
    readonly pattern?: string;
    readonly thermalConductivityWPerMK?: number;
    readonly densityKgPerM3?: number;
    readonly specificHeatJPerKgK?: number;
    readonly shgc?: number;
  }[] {
    const list = ctx !== undefined && mayBeScriptContext(ctx)
      ? (onWorkingIfAny(ctx, (model) => [...allMaterials(), ...projectMaterials(model)]) ?? allMaterials())
      : allMaterials();
    return list.map((m) => ({
      id: m.id,
      name: m.name,
      ...(m.category ? { category: m.category } : {}),
      color: m.color,
      ...(m.pattern ? { pattern: m.pattern } : {}),
      ...(m.thermalConductivityWPerMK !== undefined ? { thermalConductivityWPerMK: m.thermalConductivityWPerMK } : {}),
      ...(m.densityKgPerM3 !== undefined ? { densityKgPerM3: m.densityKgPerM3 } : {}),
      ...(m.specificHeatJPerKgK !== undefined ? { specificHeatJPerKgK: m.specificHeatJPerKgK } : {}),
      ...(m.shgc !== undefined ? { shgc: m.shgc } : {}),
    }));
  },
  /**
   * Compute steady-state ISO 6946 / ASHRAE R-value and U-value of a layered wall/roof/floor assembly from material conductivities.
   *
   * `building.assemblyThermal(layers, opts)` reads the add-ons' materials. `building.assemblyThermal(ctx, layers, opts)` also reads
   * the model's own (`project.…`), and `building.assemblyThermal(ctx, "project.stucco_cmu_ci")` reads a saved layer set by id.
   *
   * A layer without a conductivity gives null R and U and is named in `missingLayers`. `{ requireComplete: true }` stops the script instead.
   */
  assemblyThermal: assemblyThermal as AssemblyThermalFn,
  /**
   * Inspects the resolved envelope assembly & thermal metadata of a wall, slab,
   * roof, ceiling, opening, or `element_type` in the working model: authored
   * U-factor / R-value / SHGC (element overriding type), assigned material
   * thermal-mass properties (conductivity, density, specific heat), layer-set
   * reference, explicit boundary-condition override (`boundary.condition`), and
   * any incomplete or legacy-text fields that need authoring before EnergyPlus.
   */
  inspectAssembly(ctx: ScriptContext, elementOrTypeId: string): AssemblyThermalInspection {
    return onWorking(ctx, "building.inspectAssembly", (model) => {
      const el = model.elements[elementOrTypeId];
      if (!el || ("deleted" in el && el.deleted)) {
        throw new ScriptRunError(
          `Element or type "${elementOrTypeId}" not found in the script slice. Include its kind (and "element_type") in reads.kinds.`,
        );
      }
      const elVals = "values" in el && el.values ? (el.values as Readonly<Record<string, unknown>>) : undefined;
      const typeId = "typeId" in el && typeof el.typeId === "string" ? el.typeId : undefined;
      const typeEl = typeId ? model.elements[typeId] : undefined;
      const typeVals = typeEl && "values" in typeEl && typeEl.values ? (typeEl.values as Readonly<Record<string, unknown>>) : undefined;

      const pickVal = (...keys: readonly string[]): { readonly value: unknown; readonly from: "element" | "type" | "none" } => {
        for (const k of keys) {
          if (elVals && elVals[k] !== undefined && elVals[k] !== null && elVals[k] !== "") {
            return { value: elVals[k], from: "element" };
          }
        }
        for (const k of keys) {
          if (typeVals && typeVals[k] !== undefined && typeVals[k] !== null && typeVals[k] !== "") {
            return { value: typeVals[k], from: "type" };
          }
        }
        return { value: undefined, from: "none" };
      };

      const rawU = pickVal("architecture.thermal_transmittance", "thermal.u_value", "u_value");
      const rawR = pickVal("architecture.r_value", "thermal.r_value", "r_value");
      const rawShgc = pickVal("architecture.shgc", "thermal.shgc", "shgc");
      const uValue = parseThermalTextValue(rawU.value, "u_value");
      const rValue = parseThermalTextValue(rawR.value, "r_value");
      const shgc = parseThermalTextValue(rawShgc.value, "shgc");

      const matPick = pickVal(MATERIAL_ID_KEY);
      const materialId = typeof matPick.value === "string" ? matPick.value : undefined;
      const matDef = materialId ? (materialIn(model.elements, materialId) ?? undefined) : undefined;
      const layerSetPick = pickVal(MATERIAL_LAYER_SET_KEY);
      const materialLayerSetId = typeof layerSetPick.value === "string" ? layerSetPick.value : undefined;
      const boundaryPick = pickVal(ELEMENT_BOUNDARY_CONDITION_KEY);
      const boundaryCondition = typeof boundaryPick.value === "string" ? boundaryPick.value : undefined;

      const thicknessCandidate =
        ("thickness" in el && typeof el.thickness === "number" ? el.thickness : undefined) ??
        ("thicknessMm" in el && typeof el.thicknessMm === "number" ? el.thicknessMm : undefined) ??
        (typeof pickVal("thicknessMm", "thickness_mm", "architecture.thickness_mm", "wall.thickness", "slab.thickness", "roof.thickness").value === "number"
          ? (pickVal("thicknessMm", "thickness_mm", "architecture.thickness_mm", "wall.thickness", "slab.thickness", "roof.thickness").value as number)
          : undefined);

      const isGlazedOpening = el.kind === "opening" && el.openingType !== "door" && el.openingType !== "opening" && el.openingType !== "cased_opening";
      const incompleteFields: string[] = [];
      if (uValue.needsUpgrade) incompleteFields.push("uValue (legacy text — upgrade to numeric SI)");
      if (rValue.needsUpgrade) incompleteFields.push("rValue (legacy text — upgrade to numeric SI)");
      if (shgc.needsUpgrade) incompleteFields.push("shgc (legacy text — upgrade to numeric)");
      const layerSet = materialLayerSetId ? layerSetIn(model.elements, materialLayerSetId) : undefined;
      const layerSetThermal = layerSet ? assemblyThermalSummary(layerSet, { elements: model.elements }) : undefined;
      const hasAuthoredUR = uValue.parsedNumericSi !== undefined || rValue.parsedNumericSi !== undefined;
      if (materialLayerSetId && !layerSet) {
        incompleteFields.push(`material.layer_set ${materialLayerSetId} is not registered by any active add-on`);
      }
      for (const m of layerSetThermal?.missingLayers ?? []) {
        incompleteFields.push(`material.layer_set ${materialLayerSetId}: ${assemblyMissingLayerWords(m)}`);
      }
      layerSet?.layers.forEach((l, i) => {
        const m = l.thicknessMm > 0 ? materialIn(model.elements, l.materialId) : undefined;
        if (m?.thermalConductivityWPerMK !== undefined && (m.densityKgPerM3 === undefined || m.specificHeatJPerKgK === undefined)) {
          incompleteFields.push(`material.layer_set ${materialLayerSetId}: layer ${i + 1} ${l.materialId} has no density/specific heat (modelled without mass)`);
        }
      });
      if (isGlazedOpening) {
        if (uValue.parsedNumericSi === undefined) incompleteFields.push("uValue (using ASHRAE default)");
        if (shgc.parsedNumericSi === undefined) incompleteFields.push("shgc (using ASHRAE default)");
      } else if (materialLayerSetId && (!layerSetThermal || !layerSetThermal.complete) && !hasAuthoredUR) {
        incompleteFields.push("uValue/rValue (the layer set cannot give one, so the ASHRAE default is used)");
      } else if (
        !hasAuthoredUR &&
        !materialLayerSetId &&
        !(matDef?.thermalConductivityWPerMK && thicknessCandidate && thicknessCandidate > 0)
      ) {
        incompleteFields.push("uValue/rValue or thermal material + thickness (using ASHRAE default)");
      }
      if (!materialLayerSetId && matDef && (matDef.densityKgPerM3 === undefined || matDef.specificHeatJPerKgK === undefined)) {
        incompleteFields.push("material thermal mass (densityKgPerM3 / specificHeatJPerKgK missing — compiles as Material:NoMass)");
      }

      // What EnergyPlus would get for this assembly, by the compiler's own precedence.
      let effective: AssemblyThermalInspection["effective"];
      if (!isGlazedOpening && el.kind !== "opening") {
        const forKind = el.kind === "element_type" ? (el.forKinds?.[0] ?? "wall") : el.kind;
        const classId = "classId" in el && typeof el.classId === "string" ? el.classId : "";
        const category: AnalyticalSurface["category"] =
          forKind === "wall" ? "exterior_wall" : forKind === "ceiling" ? "ceiling" : forKind === "slab" && !classId.includes("roof") ? "floor_ground" : "roof";
        const probe = {
          id: `inspect:${el.id}`,
          category,
          sourceElementId: el.id,
          ...(materialLayerSetId ? { materialLayerSetId } : {}),
          ...(uValue.parsedNumericSi !== undefined ? { uValue } : {}),
          ...(rValue.parsedNumericSi !== undefined ? { rValue } : {}),
        } as unknown as AnalyticalSurface;
        const resolved = resolveSurfaceThermalAssembly(model, probe);
        if (resolved.layerSetIssue && !resolved.layerSetMissing) incompleteFields.push(resolved.layerSetIssue);
        const source: NonNullable<AssemblyThermalInspection["effective"]>["source"] =
          resolved.thermalMassMode === "default"
            ? "default"
            : resolved.layerSetId && !resolved.authoredTarget
              ? "layer_set"
              : hasAuthoredUR
                ? "authored"
                : "material";
        effective = {
          source,
          constructionName: resolved.constructionName,
          uValueWPerM2K: resolved.uValueWPerM2K,
          rSiM2KPerW: resolved.totalRSiM2KPerW,
          heatCapacityJPerM2K: resolved.heatCapacityJPerM2K,
          warnings: resolved.warnings,
        };
      }

      const name =
        ("name" in el && typeof el.name === "string" && el.name.trim()) ||
        ("label" in el && typeof el.label === "string" && el.label.trim()) ||
        el.id;
      const typeName =
        typeEl && "name" in typeEl && typeof typeEl.name === "string" && typeEl.name.trim()
          ? typeEl.name.trim()
          : undefined;

      return {
        elementId: el.id,
        kind: el.kind,
        name,
        ...(typeId ? { typeId } : {}),
        ...(typeName ? { typeName } : {}),
        ...(thicknessCandidate !== undefined ? { thicknessMm: thicknessCandidate } : {}),
        ...(materialId ? { materialId } : {}),
        ...(matDef
          ? {
              material: {
                id: matDef.id,
                name: matDef.name,
                ...(matDef.category ? { category: matDef.category } : {}),
                ...(matDef.thermalConductivityWPerMK !== undefined ? { thermalConductivityWPerMK: matDef.thermalConductivityWPerMK } : {}),
                ...(matDef.densityKgPerM3 !== undefined ? { densityKgPerM3: matDef.densityKgPerM3 } : {}),
                ...(matDef.specificHeatJPerKgK !== undefined ? { specificHeatJPerKgK: matDef.specificHeatJPerKgK } : {}),
                ...(matDef.shgc !== undefined ? { shgc: matDef.shgc } : {}),
              },
            }
          : {}),
        ...(materialLayerSetId ? { materialLayerSetId } : {}),
        ...(layerSetThermal ? { layerSetThermal } : {}),
        ...(boundaryCondition ? { boundaryCondition } : {}),
        uValue,
        rValue,
        shgc,
        ...(effective ? { effective } : {}),
        incompleteFields,
      };
    });
  },
  /**
   * A wall's, slab's or roof's material layers, exterior (or top) layer first: each layer's material, its colour,
   * thickness and function, the face its first layer is on (a wall's `material.exterior_side`), and whether the layers add up to
   * its thickness within the IFC import's tolerance (10 mm, or 2 % of a thicker element). `fits` is the check an IFC
   * import makes before bringing a file's layers in, and an IFC export makes before saying where they lie. Its own
   * layer set, else its type's. Null when it names none.
   */
  layers(ctx: ScriptContext, elementId: string): ElementLayers | null {
    return onWorking(ctx, "building.layers", (model) => {
      const el = model.elements[elementId];
      if (!el || ("deleted" in el && el.deleted)) {
        throw new ScriptRunError(`Element "${elementId}" not found in the script slice. Include its kind (and "element_type") in reads.kinds.`);
      }
      const set = layerSetOf(model.elements, el);
      if (!set) return null;
      const own = "thickness" in el && typeof el.thickness === "number" ? el.thickness : (el as { readonly thicknessMm?: unknown }).thicknessMm;
      const thicknessMm = typeof own === "number" && Number.isFinite(own) && own > 0 ? own : null;
      const sumMm = set.layers.reduce((t, l) => t + l.thicknessMm, 0);
      const totalMm = Math.round(sumMm * 100) / 100;
      const side = elementTypeValue(model.elements, el, MATERIAL_EXTERIOR_SIDE_KEY);
      const toleranceMm = thicknessMm === null ? null : layerToleranceMm(thicknessMm);
      return {
        layerSet: set.id,
        name: set.name ?? null,
        layers: set.layers.map((l) => {
          const material = materialIn(model.elements, l.materialId);
          return { materialId: l.materialId, material: material?.name ?? null, color: material?.color ?? null, opacity: material ? (material.opacity ?? 1) : null, thicknessMm: l.thicknessMm, function: l.function ?? null };
        }),
        exteriorSide: side === "left" || side === "right" ? side : null,
        totalMm,
        thicknessMm,
        toleranceMm,
        fits: thicknessMm === null || toleranceMm === null ? null : Math.abs(sumMm - thicknessMm) <= toleranceMm,
      };
    });
  },
  /** Assign a registered material id (`building.materials()`) to one or more elements. */
  setMaterial(ctx: ScriptContext, elementIds: string | readonly string[], materialId: string): void {
    const ids = typeof elementIds === "string" ? [elementIds] : [...elementIds];
    editElementValues(ctx, ids, { [MATERIAL_ID_KEY]: materialId });
  },
  /**
   * Give one or more elements a type (a custom type the model has, or a starter
   * type an add-on ships, which comes with the change), or clear it with null.
   * Any typed element (wall, slab, beam, column, component, opening) takes its
   * new type's name and stated drawn size (a face-placed wall keeps its face,
   * and openings check host bounds and neighbor overlap); clearing keeps the size.
   */
  setType(ctx: ScriptContext, elementIds: string | readonly string[], typeId: string | null): void {
    const ids = typeof elementIds === "string" ? [elementIds] : [...elementIds];
    ctx.edit({ type: "set_element_type", elementIds: ids, typeId });
  },
  /** Pin / lock elements (building, structure, parts, or MEP runs) so edits leave them alone. */
  lock(ctx: ScriptContext, elementIds: string | readonly string[], reason = "Pinned by script"): void {
    const ids = typeof elementIds === "string" ? [elementIds] : [...elementIds];
    const coreIds = ids.filter((id) => isCoreElement(ctx.model.find(id)));
    const otherIds = ids.filter((id) => !isCoreElement(ctx.model.find(id)));
    if (coreIds.length > 0) ctx.edit({ type: "lock_elements", elementIds: coreIds, state: "existing", reason });
    if (otherIds.length > 0) ctx.edit({ type: "set_element_locks", ids: otherIds, locked: true });
  },
  /** Unpin / unlock previously locked elements (building, structure, parts, or MEP runs). */
  unlock(ctx: ScriptContext, elementIds: string | readonly string[]): void {
    const ids = typeof elementIds === "string" ? [elementIds] : [...elementIds];
    const coreIds = ids.filter((id) => isCoreElement(ctx.model.find(id)));
    const otherIds = ids.filter((id) => !isCoreElement(ctx.model.find(id)));
    if (coreIds.length > 0) ctx.edit({ type: "unlock_elements", elementIds: coreIds });
    if (otherIds.length > 0) ctx.edit({ type: "set_element_locks", ids: otherIds, locked: false });
  },
  /** Canonical lockable view categories accepted by `building.lockCategory` and the `lock_category` command. */
  lockableCategories(): readonly LockableCategory[] {
    return [...LOCKABLE_CATEGORIES] as readonly LockableCategory[];
  },
  /** Lock or unlock an entire view category across the model (validated against `building.lockableCategories()`). */
  lockCategory(ctx: ScriptContext, category: string, locked = true): void {
    const normalized = category.trim();
    const legacyUnlockAllowed =
      locked === false &&
      onWorkingIfAny(ctx, (model) => organizationOf(model).lockedCategories.has(normalized)) === true;
    if (!isLockableCategory(normalized) && !legacyUnlockAllowed) {
      const suggestion = nearestLockableCategory(normalized);
      const hint = suggestion ? ` Did you mean "${suggestion}"?` : "";
      throw new ScriptRunError(
        `Unknown category "${category}".${hint} Valid categories: ${LOCKABLE_CATEGORIES.join(", ")}.`,
      );
    }
    ctx.edit({ type: "lock_category", category: normalized, locked });
  },
  /** Any kind the registry draws on a line (a beam, a grid line, a pack's own kind), by its id. */
  elements(ctx: ScriptContext, kind: string, spec: ChainSpec): ChainHandle {
    return chain(ctx, kind, spec);
  },
  /** A door in a wall with full operation, swing direction, hinge side, handing, and fire rating support; returns its id. */
  door(ctx: ScriptContext, spec: DoorSpec): string {
    assertKnownOptions(spec, DOOR_OPTIONS, "door");
    const { values, side } = resolveDoorSpecValues(ctx, spec);
    return opening(ctx, "door", spec, values, side);
  },
  /**
   * Set how far the hole a door, window or opening cuts reaches past it on each side (a frame or fitting gap around a
   * leaf); a side not given goes back to 0, and null gives the hole its own size again. The door keeps its size. The
   * kernel refuses a hole that would run past the wall's end or below its base, or into another opening's hole.
   */
  setOpeningHole(ctx: ScriptContext, openingId: string, reach: OpeningHoleReach | null): void {
    const el = ctx.model.get(openingId);
    if (el.kind !== "opening") throw new Error(`${openingId} is not a door, window or opening.`);
    ctx.edit({ type: "set_element_values", elementIds: [openingId], values: holeValues(ctx, reach ?? {}, true) });
  },
  /**
   * The sill a door, window or opening stands at above its wall's base, mm: its own `opening.sill_mm`, else its
   * type's, else 0 for a door and 900 mm for anything else. The hole, 3D, energy export and daylight all read it.
   */
  openingSill(ctx: ScriptContext, openingId: string): number {
    return onWorking(ctx, "building.openingSill", (model) => {
      const el = model.elements[openingId];
      if (el?.kind !== "opening") throw new Error(`${openingId} is not a door, window or opening.`);
      return openingSillMm(el, model.elements);
    });
  },
  /**
   * Give a door, window or opening its own sill above its wall's base (stored as `opening.sill_mm`); null clears it,
   * so the opening takes its type's sill again, else the default. The kernel refuses a sill that puts the head above
   * the wall.
   */
  setOpeningSill(ctx: ScriptContext, openingId: string, sill: Measure | null): void {
    const el = ctx.model.get(openingId);
    if (el.kind !== "opening") throw new Error(`${openingId} is not a door, window or opening.`);
    ctx.edit({ type: "set_element_values", elementIds: [openingId], values: { [OPENING_SILL_KEY]: sill === null ? null : mm(sill, "Sill height") } });
  },
  /** The hole a door, window or opening cuts in its wall, and how far it reaches past it on each side, mm. */
  openingHole(ctx: ScriptContext, openingId: string): OpeningHole {
    return onWorking(ctx, "building.openingHole", (model) => {
      const el = model.elements[openingId];
      if (el?.kind !== "opening") throw new Error(`${openingId} is not a door, window or opening.`);
      const profile = hostVoidsOf(model.elements, el.hostId).find((v) => v.elementId === el.id)?.profile;
      if (!profile) throw new Error(`${openingId} cuts no hole: its wall has no line to cut it in.`);
      const xs = profile.map((q) => q.x);
      const ys = profile.map((q) => q.y);
      const r = (n: number) => Math.round(n * 10) / 10;
      return { reach: openingCutOf(el, model.elements), width: el.width, height: el.height, from: r(Math.min(...xs)), to: r(Math.max(...xs)), bottom: r(Math.min(...ys)), top: r(Math.max(...ys)) };
    });
  },
  /** Read the effective layout, including type values. A single pane returns {}. */
  glazingDividers(ctx: ScriptContext, doorId: string): GlazingDividers {
    const { width, height, source } = glazedDoor(ctx, doorId);
    return readGlazingDividers(source.value, width, height) ?? {};
  },
  /** Replace the layout, use {} for one pane, or reset to the door type with null. */
  setGlazingDividers(ctx: ScriptContext, doorId: string, layout: GlazingDividers | null): void {
    const { width, height, source } = glazedDoor(ctx, doorId);
    if (layout === null) checkInheritedDividers(source.typeValue, width, height);
    const value = layout === null ? null : encodeGlazingDividers(layout, width, height, onWorking(ctx, "building.setGlazingDividers", unitSystemOf));
    ctx.edit({ type: "set_element_values", elementIds: [doorId], values: { [GLAZING_DIVIDERS_KEY]: value } });
  },
  /** Create a typed sectional door with generic headroom, backroom, sideroom and operator service zones; return its id. */
  sectionalDoor(ctx: ScriptContext, spec: SectionalDoorSpec): string {
    assertKnownOptions(spec, SECTIONAL_DOOR_OPTIONS, "sectional door");
    if (!spec.width || !spec.height) throw new Error("A sectional door needs an explicit width and height.");
    if (spec.trackRadiusIn !== 12 && spec.trackRadiusIn !== 15) throw new Error("Track radius must be 12 or 15 inches.");
    if (spec.liftType !== "standard" && spec.liftType !== "high_lift") throw new Error("Lift type must be standard or high_lift.");
    if (spec.operator !== undefined && spec.operator !== "trolley" && spec.operator !== "jackshaft") throw new Error("Operator must be trolley or jackshaft.");
    if (spec.operatorSide !== undefined && spec.operatorSide !== "left" && spec.operatorSide !== "right") throw new Error("Operator side must be left or right.");
    if (spec.typeId && spec.newTypeId) throw new Error("Choose either typeId for an existing sectional door or newTypeId for a new type.");
    if (spec.liftType === "high_lift" && spec.highLift === undefined) throw new Error("A high-lift sectional door needs its highLift height.");
    if (spec.liftType === "standard" && spec.highLift !== undefined) throw new Error("highLift applies to high-lift doors only.");
    const widthMm = mm(spec.width, "Sectional door width");
    const heightMm = mm(spec.height, "Sectional door height");
    const highLiftMm = spec.highLift === undefined ? 0 : mm(spec.highLift, "High lift");
    if ((spec.liftType === "high_lift" && highLiftMm <= 0) || highLiftMm >= heightMm) throw new Error("High lift must be positive and less than the door height.");
    const radiusMm = spec.trackRadiusIn * 25.4;
    const sectionCount = spec.sections ?? Math.ceil(heightMm / 450);
    if (!Number.isInteger(sectionCount) || sectionCount < 1 || sectionCount > 32) throw new Error("Section count must be a whole number from 1 to 32.");
    const operator = spec.operator ?? "trolley";
    const operatorSide = spec.operatorSide ?? "right";
    const typeId = spec.typeId ?? spec.newTypeId ?? ctx.id("sectional-door-type");
    const door = openingCommand(ctx, "door", { ...spec, typeId });
    const placement = sectionalDoorCommands(door);
    // Generic planning values, not manufacturer data (verify with the selected manufacturer):
    // headroom = high lift + track radius + 2 in for the operator; backroom = door height less the high lift
    // + 18 in, or + 48 in with a trolley operator at the end of its rail; sideroom = 5 1/2 in per jamb;
    // a jackshaft operator also needs service room beside the jamb on its side, a trolley operator does not.
    const headroomMm = Math.round(highLiftMm + radiusMm + 2 * 25.4);
    const backroomMm = Math.round(Math.max(600, heightMm - highLiftMm + (operator === "trolley" ? 48 : 18) * 25.4));
    const sideMm = Math.round(5.5 * 25.4);
    const operatorServiceMm = operator === "jackshaft" ? 450 : null;
    const typeValues = {
      "architecture.sectional_track_radius_mm": radiusMm,
      "architecture.sectional_lift_type": spec.liftType,
      ...(spec.liftType === "high_lift" ? { "architecture.sectional_high_lift_mm": highLiftMm } : {}),
      "architecture.sectional_section_count": sectionCount,
      "architecture.sectional_operator": operator,
      "architecture.keep_out_headroom_mm": headroomMm,
      "architecture.keep_out_backroom_mm": backroomMm,
      "architecture.keep_out_sideroom_left_mm": sideMm,
      "architecture.keep_out_sideroom_right_mm": sideMm,
      ...(operatorServiceMm === null ? {} : { "architecture.keep_out_operator_service_mm": operatorServiceMm, "architecture.keep_out_operator_side": operatorSide }),
    } as const;
    if (spec.typeId) {
      const existing = ctx.model.get(spec.typeId);
      if (existing.kind !== "element_type" || existing.classId !== "arch.sectional_door" || !existing.forKinds?.includes("opening")) {
        throw new Error(`${spec.typeId} must be an existing sectional overhead door type for openings.`);
      }
      const compatibleSize = existing.size?.widthMm === widthMm && existing.size?.heightMm === heightMm;
      const compatibleValues = Object.entries(typeValues).every(([key, value]) => existing.values?.[key] === value);
      if (!compatibleSize || !compatibleValues) {
        throw new Error(`${spec.typeId} does not match the requested sectional door dimensions, sections, track, lift, operator, and fixed clearances; use newTypeId to create a separate type.`);
      }
    } else {
      ctx.edit({
        type: "create_element_type",
        typeId,
        name: spec.mark ? `Sectional door ${spec.mark}` : "Sectional overhead door",
        classId: "arch.sectional_door",
        forKinds: ["opening"],
        size: { widthMm, heightMm },
        values: typeValues,
      });
    }
    for (const command of placement) ctx.edit(command);
    return door.elementId;
  },
  /** Flip an existing door's hinge/hand (`"hinge"`), swing face (`"swing"`), or both (`"both"`). */
  flipDoor(ctx: ScriptContext, doorId: string, which: "hinge" | "swing" | "both" = "swing"): void {
    const el = ctx.model.get(doorId);
    if (el.kind !== "opening" || el.openingType !== "door") throw new Error(`${doorId} is not a door.`);
    const vals = el.values ?? {};
    const patch: Record<string, string | number | boolean | null> = {};
    if (which === "swing" || which === "both") {
      const curSide =
        vals["host.side"] === -1
          ? -1
          : vals["host.side"] === 1
            ? 1
            : String(vals["architecture.door_swing"] ?? "").toUpperCase() === "OUTWARD"
              ? -1
              : String(vals["architecture.door_handing"] ?? "").toUpperCase().endsWith("R")
                ? -1
                : 1;
      const nextSide: 1 | -1 = curSide === 1 ? -1 : 1;
      patch["host.side"] = nextSide;
      if (typeof vals["architecture.door_swing"] === "string") patch["architecture.door_swing"] = nextSide === -1 ? "OUTWARD" : "INWARD";
      if (typeof vals["architecture.door_handing"] === "string") {
        const h = vals["architecture.door_handing"].toUpperCase();
        const flipSwing: Readonly<Record<string, string>> = { LH: "LHR", LHR: "LH", RH: "RHR", RHR: "RH" };
        if (flipSwing[h]) patch["architecture.door_handing"] = flipSwing[h]!;
      }
    }
    if (which === "hinge" || which === "both") {
      const curOp = typeof vals["architecture.door_operation"] === "string" ? vals["architecture.door_operation"].toUpperCase() : "SINGLE_SWING_LEFT";
      const nextOp = HANDED_DOOR_FLIP[curOp];
      if (!nextOp) throw new Error(`Door ${doorId} (${curOp}) is symmetric and has no hinge side to flip.`);
      patch["architecture.door_operation"] = nextOp;
      const curH = typeof patch["architecture.door_handing"] === "string" ? patch["architecture.door_handing"] : typeof vals["architecture.door_handing"] === "string" ? vals["architecture.door_handing"].toUpperCase() : undefined;
      if (curH) {
        const flipHinge: Readonly<Record<string, string>> = { LH: "RH", RH: "LH", LHR: "RHR", RHR: "LHR" };
        if (flipHinge[curH]) patch["architecture.door_handing"] = flipHinge[curH]!;
      }
    }
    ctx.edit({ type: "set_element_values", elementIds: [doorId], values: patch });
  },
  /** A passage with two jambs and a head, without a leaf or hardware. It reaches the floor unless `sill` or its type says otherwise. */
  opening(ctx: ScriptContext, spec: CasedOpeningSpec): string {
    assertKnownOptions(spec, CASED_OPENING_OPTIONS, "opening");
    if (!spec.width || !spec.height || mm(spec.width, "Width") <= 100 || mm(spec.height, "Height") <= 100)
      throw new Error("Give a cased opening a rough width and height over 100 mm to fit its trim.");
    if (spec.frameDepth && mm(spec.frameDepth, "Frame depth") <= 0) throw new Error("Frame depth must be positive.");
    if (Object.keys(spec.values ?? {}).some(key => key.startsWith("architecture.door_") || key === "architecture.glazed_leaf"))
      throw new Error("A cased opening has no door leaf. Use building.door for door properties.");
    const defaults = spec.sill !== undefined || spec.values?.[OPENING_SILL_KEY] !== undefined ? undefined
      : onWorking(ctx, "building.opening", ({ elements }) => newCasedOpeningValues(elements, spec.typeId));
    return opening(ctx, "cased_opening", spec, defaults);
  },
  /**
   * A plain opening in a wall that nothing fills: a sleeve or framed hole a pipe or duct is meant to pass through.
   * A straight run whose whole section passes through it, or ends inside it at a louver or wall cap, is listed as a penetration, not a clash,
   * and a part seated in it (a unit's wall plenum) meets no wall; one that clips its rim is still a hard clash that says the opening is too small or off-centre.
   * Cut as a beam pocket, a girder or column through it meets no wall in the structure check (`struct.member_clash`). Give `diameter` or both `width` and `height`, plus `sill`; returns its id.
   */
  wallOpening(ctx: ScriptContext, spec: WallOpeningSpec): string {
    assertKnownOptions(spec, WALL_OPENING_OPTIONS, "wallOpening");
    if (spec.diameter !== undefined) {
      if (spec.width !== undefined || spec.height !== undefined || !(mm(spec.diameter, "Diameter") > 0))
        throw new Error("Specify a positive diameter alone or both width and height.");
      return opening(ctx, "opening", { ...spec, width: spec.diameter, height: spec.diameter }, { [OPENING_SHAPE_KEY]: "round" });
    }
    if (spec.width === undefined || spec.height === undefined) throw new Error("A wall opening needs a width and a height.");
    return opening(ctx, "opening", spec);
  },
  /** A window in a wall with optional sill height, partitioning, frame depth, and external flag; returns its id. */
  window(ctx: ScriptContext, spec: WindowSpec): string {
    assertKnownOptions(spec, WINDOW_OPTIONS, "window");
    const extra: Record<string, string | number | boolean> = {};
    if (spec.partitioning) extra["architecture.window_partitioning"] = normalizeWindowPartitioning(spec.partitioning);
    return opening(ctx, "window", spec, extra);
  },
  /** Available built-in and add-on space uses, each with what its row defines: default occupant density per 1,000 ft², outdoor air per person and per ft², exhaust per ft², its recirculation limit, the clause those come from, ASHRAE 90.1 LPD and plug-load density. */
  spaceUses(ctx: ScriptContext): readonly SpaceUseSummary[] {
    return onWorking(ctx, "building.spaceUses", () =>
      spaceUseCatalog().catalog.rows.map((r) => {
        const rateWPerFt2 = (key: string): number | undefined => {
          const hit = r.rates.find((x) => x.key === key);
          if (!hit) return undefined;
          const u = hit.unit as "W/ft2" | "W/m2" | "VA/ft2" | "VA/m2";
          if (u !== "W/ft2" && u !== "W/m2" && u !== "VA/ft2" && u !== "VA/m2") return undefined;
          return Math.round(measureIn(measure("power_per_area", hit.value, u), "W/ft2") * 100) / 100;
        };
        const lpdWPerFt2 = rateWPerFt2("mechanical.lighting_power_density");
        const plugLoadWPerFt2 = rateWPerFt2("mechanical.plug_load_density");
        // A rate in the code's own unit, read in the unit the summary prints; a unit of another kind is left out, never guessed.
        const airRate = (key: string, kind: "airflow_per_person" | "airflow_per_area", unit: "cfm/occ" | "cfm/ft2"): number | undefined => {
          const hit = r.rates.find((x) => x.key === key);
          if (!hit || !unitAllowed(kind, hit.unit)) return undefined;
          return Math.round(convert(hit.value, hit.unit as UnitCode, unit) * 10000) / 10000;
        };
        const citeText = (c: { readonly code: string; readonly edition: string | null; readonly clause: string; readonly verified: boolean }): string =>
          `${c.code}${c.edition ? ` ${c.edition}` : ""} ${c.clause}${c.verified ? "" : " (not verified)"}`;
        const outdoorAirCfmPerPerson = airRate("outdoor_air_people", "airflow_per_person", "cfm/occ");
        const outdoorAirCfmPerFt2 = airRate("outdoor_air_area", "airflow_per_area", "cfm/ft2");
        const exhaustCfmPerFt2 = airRate("exhaust_area", "airflow_per_area", "cfm/ft2");
        const ventilationRate = r.rates.find((x) => x.key === "outdoor_air_people" || x.key === "outdoor_air_area" || x.key === "exhaust_area");
        return {
          id: r.id,
          name: r.name,
          category: r.category,
          ...(r.occupantsPer1000Ft2 ? { occupantsPer1000Ft2: r.occupantsPer1000Ft2.value } : {}),
          ...(lpdWPerFt2 !== undefined ? { lpdWPerFt2 } : {}),
          ...(plugLoadWPerFt2 !== undefined ? { plugLoadWPerFt2 } : {}),
          ...(outdoorAirCfmPerPerson !== undefined ? { outdoorAirCfmPerPerson } : {}),
          ...(outdoorAirCfmPerFt2 !== undefined ? { outdoorAirCfmPerFt2 } : {}),
          ...(exhaustCfmPerFt2 !== undefined ? { exhaustCfmPerFt2 } : {}),
          ...(r.recirculation ? { recirculation: { maxSupplyFraction: r.recirculation.maxSupplyFraction, why: r.recirculation.why, cite: citeText(r.recirculation.cite) } } : {}),
          ...(ventilationRate ? { ventilationCite: citeText(ventilationRate.cite) } : {}),
          ...(r.note ? { note: r.note } : {}),
        };
      }),
    );
  },
  /** A space (room) on a level, with its number, name, optional space use and occupants; returns its id. */
  space(ctx: ScriptContext, spec: SpaceSpec): string {
    const spaceId = spec.id ?? ctx.id("space");
    const use = spec.use !== undefined ? resolveSpaceUse(ctx, spec.use) : undefined;
    const space: CreateSpace["spaces"][number] = {
      spaceId,
      number: spec.number,
      name: spec.name,
      levelId: levelOf(ctx, spec.level),
      ...(spec.outline ? { outline: spec.outline.map((p, i) => planMm(p, `Outline point ${i + 1}`)) } : {}),
      ...(spec.ceilingHeight ? { ceilingHeightMm: mm(spec.ceilingHeight, "Ceiling height") } : {}),
      ...(spec.occupants !== undefined ? { occupants: spec.occupants } : {}),
      ...(use ? { use } : {}),
    };
    ctx.edit({ type: "create_space", spaces: [space] });
    return spaceId;
  },
  /** Compare modeled widths at explicitly selected sections. Does not find a route or check clear width. */
  passageBottleneckEvidence,
  /** Review what rejoining a saved native split would do, without editing it. */
  previewSpaceRejoin(ctx: ScriptContext, spec: SpaceRejoinSpec): SpaceRejoinReview {
    return previewSpaceRejoin(ctx, spec);
  },

  /** Review or stage a bounded redraw of explicitly selected drawn spaces. */
  redrawSpaceRegion(ctx: ScriptContext, input: SpaceRegionRedraw): SpaceRegionReview {
    const planned = onWorking(ctx, "building.redrawSpaceRegion", (model) => {
      const step: RedrawSpacesInRegion = { type: "redraw_spaces_in_region", modelId: model.modelId, baseRevision: model.revision,
        levelId: input.levelId, region: { min: planMm(input.region.min, "region min"), max: planMm(input.region.max, "region max") },
        keepSpaceIds: [...input.keepSpaceIds],
        spaces: input.spaces.map(({ spaceId, outline }) => ({ spaceId, outline: outline.map((point) => planMm(point, "space outline")) })),
      };
      return { step, result: executeCommand(model, step) };
    });
    if (!planned.result.ok) return { state: "refused", reason: planned.result.error.message, elementIds: planned.result.error.elementIds ?? [] };
    if (input.stage) ctx.edit(planned.step);
    return { state: input.stage ? "staged" : "reviewed", baseRevision: planned.step.baseRevision,
      changedIds: planned.result.changedIds, keptIds: planned.step.keepSpaceIds };
  },
  /** Generate native translated options using the redraw guard on every candidate. */
  layoutSpaceRegion(ctx: ScriptContext, input: SpaceRegionLayout): SpaceRegionLayoutReport {
    const policy = "rectangular-anchors-v1";
    const planned = onWorking(ctx, "building.layoutSpaceRegion", (model): { report: SpaceRegionLayoutReport; step?: RedrawSpacesInRegion } => {
      const refusal = (reason: string, elementIds: readonly string[] = []) => ({ report: { state: "refused", reason, elementIds } } as const);
      const region = { min: planMm(input.region.min, "region min"), max: planMm(input.region.max, "region max") };
      if (![region.min.x, region.min.y, region.max.x, region.max.y].every(Number.isFinite) ||
        !(region.min.x < region.max.x && region.min.y < region.max.y)) return refusal("Draw a finite region with positive width and height.");
      const keptIds = [...input.keepSpaceIds].sort();
      if (keptIds.length > 16 || new Set(keptIds).size !== keptIds.length || keptIds.includes(input.moveSpaceId)) {
        return refusal("Choose one space to move and up to 16 different spaces to keep.");
      }
      const drawnOutline = (id: string) => {
        const space = model.elements[id];
        return space?.kind === "space" && space.origin.kind === "drawn" && space.levelId === input.levelId &&
          space.bounds.kind === "outline" && space.bounds.outline.length >= 3 && space.bounds.outline.length <= 128 &&
          space.bounds.outline.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)) ? space.bounds.outline : undefined;
      };
      const outline = drawnOutline(input.moveSpaceId);
      if (!outline) return refusal("Read one explicitly drawn space on the reviewed level before laying it out.", [input.moveSpaceId]);
      const held = keptIds.map((id) => ({ id, outline: drawnOutline(id) }));
      const missing = held.filter((space) => !space.outline).map((space) => space.id);
      if (missing.length) return refusal("Read each kept space as an explicitly drawn space on the reviewed level.", missing);
      const baseRevision = model.revision;
      const modelId = model.modelId;
      // Settings edits can leave the touched element list empty. Only the original input can issue a saved basis.
      const savedSlice = onUneditedInput(ctx, "building.layoutSpaceRegion", (saved, slice) => saved === model ? slice : undefined);
      const level = ctx.model.find(input.levelId);
      const scope = { policy, levelId: input.levelId, elevation: level?.kind === "level" ? level.elevationMm : null,
        region, moveSpaceId: input.moveSpaceId, keptIds };
      const editBasis = savedSlice?.modelId === modelId && savedSlice.revision === baseRevision &&
        scope.elevation !== null && Number.isFinite(scope.elevation) ? spaceRegionEditBasis(modelId, baseRevision, scope, outline,
          held.flatMap(({ id, outline }) => outline ? [{ id, outline }] : [])) : undefined;
      if (input.carry !== undefined && !editBasis) return refusal("Carry edits only from the saved model, without editing in the same script.");
      const carry = input.carry !== undefined && editBasis ? reviewSpaceRegionEditCarry(input.carry, editBasis) : undefined;
      if (carry?.state === "conflict") return refusal(carry.reason, carry.ids.length ? carry.ids : [input.moveSpaceId]);
      const inputDigest = "sha256:" + sha256HexOf(canonicalJson({ policy, modelId, baseRevision, levelId: input.levelId, region,
        moveSpaceId: input.moveSpaceId, outline, held, ...(carry ? { carry } : {}) }));
      if (input.stage && input.stage.inputDigest !== inputDigest) return refusal("The model, saved revision or layout inputs changed. Review the options again.");
      const minX = Math.min(...outline.map((p) => p.x));
      const minY = Math.min(...outline.map((p) => p.y));
      const maxX = Math.max(...outline.map((p) => p.x));
      const maxY = Math.max(...outline.map((p) => p.y));
      const width = maxX - minX;
      const depth = maxY - minY;
      if (minX < region.min.x || minY < region.min.y || maxX > region.max.x || maxY > region.max.y) {
        return refusal("The selected space must already be inside the reviewed region.", [input.moveSpaceId]);
      }
      // Up to nine explicit sample anchors, not an exhaustive layout search.
      const anchors = (lo: number, hi: number, size: number) => [lo, lo + (hi - lo - size) / 2, hi - size];
      const options: SpaceRegionLayoutOption[] = [];
      const rejected: { id: string; reason: string }[] = [];
      const tried = new Set<string>();
      const point = (x: number, y: number): PlanPoint => ({ x: measure("length", x, "mm"), y: measure("length", y, "mm") });
      let selected: RedrawSpacesInRegion | undefined;
      anchors(region.min.y, region.max.y, depth).forEach((y, row) => {
        anchors(region.min.x, region.max.x, width).forEach((x, col) => {
          const key = canonicalJson([x, y]);
          if (tried.has(key)) return;
          tried.add(key);
          const id = `x${col + 1}-y${row + 1}`;
          const step: RedrawSpacesInRegion = { type: "redraw_spaces_in_region", modelId, baseRevision, levelId: input.levelId,
            region, keepSpaceIds: keptIds, spaces: [{ spaceId: input.moveSpaceId,
              outline: outline.map((p) => ({ x: x + (p.x - minX), y: y + (p.y - minY) })) }] };
          const result = executeCommand(model, step);
          if (!result.ok) {
            rejected.push({ id, reason: result.error.message });
            return;
          }
          options.push({ id, min: point(x, y), max: point(x + width, y + depth) });
          if (input.stage?.id === id) selected = step;
        });
      });
      if (input.stage && !selected) return refusal("That option is not eligible. Choose an accepted ID and its current layout digest.", [input.moveSpaceId]);
      return { ...(selected ? { step: selected } : {}), report: { state: selected ? "staged" : "reviewed", policy, modelId, baseRevision,
        inputDigest, moveSpaceId: input.moveSpaceId, keptIds, options, rejected, ...(input.stage ? { selectedId: input.stage.id } : {}),
        ...(editBasis ? { editBasis } : {}), ...(carry ? { carried: { adoptedSpaceIds: carry.adoptedSpaceIds,
          fromRevision: carry.fromRevision, toRevision: carry.toRevision } } : {}) } };
    });
    if (planned.step) ctx.edit(planned.step);
    return planned.report;
  },
  /** Edits an existing space's number, name, level, outline, pinned use (`null` clears), occupants (`null` reverts to use default), heights, or note. */
  /** Compare exact native hosted ceiling evidence across one saved zone. */
  zoneCeilingAssembly(ctx: ScriptContext, spec: ZoneCeilingAssemblySpec): ZoneCeilingAssemblyReport {
    return zoneCeilingAssembly(ctx, spec);
  },

  editSpace(ctx: ScriptContext, spaceId: string, changes: SpaceEditSpec): void {
    const use = changes.use === undefined ? undefined : changes.use === null ? null : resolveSpaceUse(ctx, changes.use);
    const command: EditSpace = {
      type: "edit_space",
      spaceId,
      ...(changes.retrace ? { retrace: true } : {}),
      ...(changes.number !== undefined ? { number: changes.number } : {}),
      ...(changes.name !== undefined ? { name: changes.name } : {}),
      ...(changes.level !== undefined ? { levelId: levelOf(ctx, changes.level) } : {}),
      ...(changes.outline !== undefined ? { outline: changes.outline.map((p, i) => planMm(p, `Outline point ${i + 1}`)) } : {}),
      ...(use !== undefined ? { use } : {}),
      ...(changes.occupants !== undefined ? { occupants: changes.occupants } : {}),
      ...(changes.ceilingHeight !== undefined ? { ceilingHeightMm: changes.ceilingHeight === null ? null : mm(changes.ceilingHeight, "Ceiling height") } : {}),
      ...(changes.slabToSlab !== undefined ? { slabToSlabMm: changes.slabToSlab === null ? null : mm(changes.slabToSlab, "Slab to slab") } : {}),
      ...(changes.note !== undefined ? { note: changes.note } : {}),
    };
    ctx.edit(command);
  },
  /** Review or propose one nonstructural rectangular ceiling finish in an exact saved native space under a named slab. */
  reviewHostedFinish(ctx: ScriptContext, spec: HostedFinishSpec): HostedFinishResult {
    const planned = onCompleteWorking(ctx, "building.reviewHostedFinish", (model) => {
      const saved = onUneditedInput(ctx, "building.reviewHostedFinish", (input) => input === model);
      if (!saved) return { result: { status: "withheld" as const, reason: "Review a saved space and slab in a separate run before proposing a finish." }, command: undefined };
      return prepareHostedFinish(model, spec);
    });
    if (planned.command) ctx.edit(planned.command);
    return planned.result;
  },
  /** A ceiling at a height above its level, flat or sloped; returns its id. Pass `grid` for a real-scale configurable ACT tile grid (`2x4`, `2x2`, or custom pitch/origin/rotation). */
  ceiling(ctx: ScriptContext, spec: CeilingSpec): string {
    const ceilingId = spec.id ?? ctx.id("ceiling");
    const ceiling: CreateCeiling["ceilings"][number] = {
      ceilingId,
      levelId: levelOf(ctx, spec.level),
      outline: spec.outline.map((p, i) => planMm(p, `Ceiling corner ${i + 1}`)),
      heightMm: mm(spec.height, "Ceiling height"),
      ...(spec.thickness !== undefined ? { thicknessMm: mm(spec.thickness, "Ceiling thickness") } : {}),
      ...(spec.space ? { spaceId: spec.space } : {}),
      ...(spec.form ? { form: spec.form } : {}),
      ...planHoles(spec.holes, "Hole"),
      ...(spec.slope ? { slope: spec.slope } : {}),
      ...(spec.reference ? { reference: planMm(spec.reference, "Height reference") } : {}),
      ...(spec.grid ? { grid: ceilingGridMm(spec.grid) } : {}),
      ...(spec.typeId ? { typeId: spec.typeId } : {}),
    };
    ctx.edit({ type: "create_ceiling", ceilings: [ceiling] });
    if (spec.material) {
      ctx.edit({ type: "set_element_values", elementIds: [ceilingId], values: { [MATERIAL_ID_KEY]: spec.material } });
    }
    return ceilingId;
  },
  /**
   * Snaps a plan point `near` to the exact center of the nearest real-scale ACT ceiling tile cell
   * so 2'×4' LED troffers (full cell) and 2'×2' HVAC diffusers/grilles (pass `{ deviceWidth: units.in(24), deviceDepth: units.in(24) }`)
   * seat cleanly inside T-bar grid tiles. Pass either a ceiling element id (already created or read) or a `CeilingGridSpec`.
   */
  ceilingTileCenter(
    ctx: ScriptContext,
    ceilingOrGrid: string | CeilingGridSpec,
    near: PlanPoint,
    opts?: { readonly deviceWidth?: Measure; readonly deviceDepth?: Measure },
  ): PlanPoint {
    let grid: CeilingGrid | null;
    if (typeof ceilingOrGrid === "string") {
      grid = onWorking(ctx, "building.ceilingTileCenter", (model) => {
        const el = model.elements[ceilingOrGrid];
        if (!el || el.kind !== "ceiling") throw new ScriptRunError(`No ceiling "${ceilingOrGrid}" in this run or what the script reads.`);
        return ceilingGrid(el as Ceiling);
      });
      if (!grid) throw new ScriptRunError(`Ceiling "${ceilingOrGrid}" has no explicit tile grid; pass grid: { preset: "2x4" } on building.ceiling or pass a CeilingGridSpec.`);
    } else {
      grid = ceilingGridMm(ceilingOrGrid);
    }
    const p = ceilingGridCellCenter(grid, planMm(near, "Ceiling tile target"), {
      ...(opts?.deviceWidth ? { deviceWidthMm: mm(opts.deviceWidth, "Device width") } : {}),
      ...(opts?.deviceDepth ? { deviceDepthMm: mm(opts.deviceDepth, "Device depth") } : {}),
    });
    return { x: measure("length", p.x, "mm"), y: measure("length", p.y, "mm") };
  },

  /**
   * Reads the model's site geographic location, climate reference, design-day
   * conditions, true north angle, and derived ISA barometric pressure.
   */
  siteLocation(ctx: ScriptContext): SiteLocationReport {
    return onWorking(ctx, "building.siteLocation", (model) => {
      const site = siteOf(model);
      return {
        trueNorthDeg: site.trueNorthDeg,
        planNorthLabel: site.planNorthLabel?.trim() || "Plan North",
        isRotatedFromTrueNorth: Math.abs(site.trueNorthDeg) > 0.05,
        elevationMm: siteElevationMm(site),
        barometricPressurePa: Math.round(siteBarometricPressurePa(site) * 100) / 100,
        ...(site.location ? { location: site.location } : {}),
        ...(site.climate ? { climate: site.climate } : {}),
        designConditions: site.designConditions ?? [],
      };
    });
  },

  /**
   * Sets or updates geographic location, climate/weather reference, and
   * design-day conditions on the model's `SiteElement` (`set_site_location`).
   * Quantities (`elevation`, `dryBulb`, `wetBulb`, `dailyRange`, `windSpeed`)
   * accept `@permitzip/bim-units` `Measure` values so units stay strictly typed.
   */
  setSiteLocation(ctx: ScriptContext, spec: SetSiteLocationSpec): void {
    const tempC = (v: Measure | number, what: string): number => {
      if (typeof v === "number") {
        if (!Number.isFinite(v)) throw new ScriptRunError(`${what} must be a finite number.`);
        return v;
      }
      if (v.kind !== "temperature") throw new ScriptRunError(`${what} must be a temperature measure, got ${v.kind}.`);
      return measureIn(v, "degC");
    };
    const deltaC = (v: Measure | number, what: string): number => {
      if (typeof v === "number") {
        if (!Number.isFinite(v)) throw new ScriptRunError(`${what} must be a finite number.`);
        return v;
      }
      if (v.kind !== "temperature_delta") throw new ScriptRunError(`${what} must be a temperature_delta measure, got ${v.kind}.`);
      return measureIn(v, "delta_degC");
    };
    const speedMPerS = (v: Measure | number, what: string): number => {
      if (typeof v === "number") {
        if (!Number.isFinite(v)) throw new ScriptRunError(`${what} must be a finite number.`);
        return v;
      }
      if (v.kind !== "velocity") throw new ScriptRunError(`${what} must be a velocity measure, got ${v.kind}.`);
      return measureIn(v, "m/s");
    };
    const location =
      spec.location === undefined
        ? undefined
        : spec.location === null
          ? null
          : {
              latitudeDeg: spec.location.latitudeDeg,
              longitudeDeg: spec.location.longitudeDeg,
              ...(spec.location.elevation !== undefined ? { elevationMm: mm(spec.location.elevation, "Site elevation") } : {}),
              ...(spec.location.timeZoneOffsetHours !== undefined ? { timeZoneOffsetHours: spec.location.timeZoneOffsetHours } : {}),
              ...(spec.location.label !== undefined ? { label: spec.location.label } : {}),
            };
    const designConditions =
      spec.designConditions === undefined
        ? undefined
        : spec.designConditions === null
          ? null
          : spec.designConditions.map((d) => ({
              id: d.id,
              label: d.label,
              season: d.season,
              ...(d.basis !== undefined ? { basis: d.basis } : {}),
              dryBulbC: tempC(d.dryBulb, `Design condition "${d.id}" dryBulb`),
              ...(d.wetBulb !== undefined ? { wetBulbC: tempC(d.wetBulb, `Design condition "${d.id}" wetBulb`) } : {}),
              ...(d.dewPoint !== undefined ? { dewPointC: tempC(d.dewPoint, `Design condition "${d.id}" dewPoint`) } : {}),
              ...(d.enthalpy !== undefined || d.enthalpyBtuLb !== undefined ? { enthalpyKJPerKg: moistAirInputKJPerKg(d.enthalpy, d.enthalpyBtuLb, `Design condition "${d.id}" enthalpy`) } : {}),
              ...(d.relativeHumidity !== undefined ? { relativeHumidity: d.relativeHumidity } : {}),
              ...(d.dailyRange !== undefined ? { dailyRangeC: deltaC(d.dailyRange, `Design condition "${d.id}" dailyRange`) } : {}),
              ...(d.month !== undefined ? { month: d.month } : {}),
              ...(d.day !== undefined ? { day: d.day } : {}),
              ...(d.windSpeed !== undefined ? { windSpeedMPerS: speedMPerS(d.windSpeed, `Design condition "${d.id}" windSpeed`) } : {}),
              ...(d.windDirectionDeg !== undefined ? { windDirectionDeg: d.windDirectionDeg } : {}),
              ...(d.skyClearness !== undefined ? { skyClearness: d.skyClearness } : {}),
            }));
    ctx.edit({
      type: "set_site_location",
      ...(location !== undefined ? { location } : {}),
      ...(spec.climate !== undefined ? { climate: spec.climate } : {}),
      ...(designConditions !== undefined ? { designConditions } : {}),
    });
  },

  /**
   * Extracts deterministic 3D analytical space boundaries (walls, floors,
   * roofs/ceilings, hosted sub-surfaces, outward normals, net/gross areas,
   * WWR, watertight closure, and reflex corners) for one space or every
   * footprinted space in the model.
   */
  spaceBoundaries(ctx: ScriptContext, spaceId?: string): SpaceAnalyticalBoundaries | BuildingSpaceBoundariesReport {
    return onWorking(ctx, "building.spaceBoundaries", (model) => {
      if (spaceId !== undefined) {
        const one = extractSpaceAnalyticalBoundaries(model, asElementId(spaceId));
        if (!one) {
          throw new ScriptRunError(
            `Space "${spaceId}" has no analytical boundary geometry (missing space or empty footprint). Include "space", "wall", "slab", and "opening" in reads.kinds.`,
          );
        }
        return one;
      }
      const all = extractModelAnalyticalBoundaries(model);
      return {
        spaces: all.spaces,
        shadingSurfaces: all.shadingSurfaces,
        verticalVoidLinks: all.verticalVoidLinks,
        totals: all.totals,
      };
    });
  },

  /**
   * Runs a model-wide building-envelope and thermal-readiness audit over all
   * extracted 3D space boundaries: flags non-convex spaces (reflex corners),
   * unclosed spaces, ambiguous default heights, legacy text thermal values
   * (e.g. text glazing U-values needing upgrade), out-of-bounds or overlapping
   * hosted openings, and per-space / overall WWR.
   */
  envelopeAudit(ctx: ScriptContext): EnvelopeAuditReport {
    return onWorking(ctx, "building.envelopeAudit", (model) => {
      const extracted = extractModelAnalyticalBoundaries(model);
      const nonConvexSpaces: EnvelopeAuditReport["nonConvexSpaces"][number][] = [];
      const ambiguousHeightSpaces: EnvelopeAuditReport["ambiguousHeightSpaces"][number][] = [];
      const legacyThermalValues: EnvelopeAuditReport["legacyThermalValues"][number][] = [];
      const openingGeometryIssues: EnvelopeAuditReport["openingGeometryIssues"][number][] = [];
      const seenLegacy = new Set<string>();
      const seenOpening = new Set<string>();

      for (const sp of extracted.spaces) {
        if (!sp.isConvex && sp.reflexVertices.length > 0) {
          nonConvexSpaces.push({
            spaceId: sp.spaceId,
            spaceNumber: sp.spaceNumber,
            spaceName: sp.spaceName,
            reflexVertices: sp.reflexVertices,
          });
        }
        if (sp.verticalBounds.isAmbiguousDefault) {
          ambiguousHeightSpaces.push({
            spaceId: sp.spaceId,
            spaceNumber: sp.spaceNumber,
            spaceName: sp.spaceName,
            fallbackHeightMm: sp.verticalBounds.heightMm,
          });
        }
        for (const surf of sp.surfaces) {
          if (surf.sourceElementId) {
            for (const [field, tv] of [
              ["uValue", surf.uValue],
              ["rValue", surf.rValue],
            ] as const) {
              if (tv?.needsUpgrade) {
                const key = `${surf.sourceElementId}:${field}`;
                if (!seenLegacy.has(key)) {
                  seenLegacy.add(key);
                  legacyThermalValues.push({
                    elementId: surf.sourceElementId,
                    surfaceCategory: surf.category,
                    field,
                    originalText: tv.originalText ?? "",
                    ...(tv.parsedNumericSi !== undefined ? { parsedNumericSi: tv.parsedNumericSi } : {}),
                  });
                }
              }
            }
          }
          for (const sub of surf.subSurfaces) {
            for (const [field, tv] of [
              ["uValue", sub.uValue],
              ["shgc", sub.shgc],
            ] as const) {
              if (tv.needsUpgrade) {
                const key = `${sub.elementId}:${field}`;
                if (!seenLegacy.has(key)) {
                  seenLegacy.add(key);
                  legacyThermalValues.push({
                    elementId: sub.elementId,
                    surfaceCategory: sub.openingType,
                    field,
                    originalText: tv.originalText ?? "",
                    ...(tv.parsedNumericSi !== undefined ? { parsedNumericSi: tv.parsedNumericSi } : {}),
                  });
                }
              }
            }
            if ((!sub.withinHostBounds || sub.overlapsSiblingIds.length > 0) && !seenOpening.has(sub.elementId)) {
              seenOpening.add(sub.elementId);
              openingGeometryIssues.push({
                elementId: sub.elementId,
                hostSurfaceId: sub.hostSurfaceId,
                withinHostBounds: sub.withinHostBounds,
                overlapsSiblingIds: sub.overlapsSiblingIds,
              });
            }
          }
        }
      }

      const unclosedSpaces: EnvelopeAuditReport["unclosedSpaces"][number][] = [];
      for (const sp of elementsOfKind(model.elements, "space")) {
        if (sp.bounds.kind === "none") {
          unclosedSpaces.push({ spaceId: sp.id, spaceNumber: sp.number, spaceName: sp.name, reason: "no_outline" });
        } else if (sp.bounds.kind === "bounded" && sp.bounds.open) {
          unclosedSpaces.push({ spaceId: sp.id, spaceNumber: sp.number, spaceName: sp.name, reason: "open_boundary" });
        }
      }

      return {
        totals: {
          ...extracted.totals,
          shadingSurfaceCount: extracted.shadingSurfaces.length,
        },
        nonConvexSpaces,
        unclosedSpaces,
        ambiguousHeightSpaces,
        legacyThermalValues,
        openingGeometryIssues,
      };
    });
  },

  /**
   * Defines or updates a reusable unit/assembly `load_template` in the service catalog.
   * Any `load_point` instances referencing `spec.key` via `templateKey` resolve their
   * quantities live from `items` and/or `sourceGroupId`. Missing starter connection types
   * named in `items` (e.g. `"WC-FT"`, `"LAV"`, `"SHW"`, `"KS"`) are adopted automatically.
   */
  loadTemplate(ctx: ScriptContext, spec: LoadTemplateSpec): LoadTemplateSummary {
    const items: LoadTemplateItem[] = (spec.items ?? []).map((item) => ({
      ...(item.connectionType ? { connectionType: item.connectionType } : {}),
      count: item.count ?? 1,
      ...(item.service ? { service: item.service } : {}),
      ...(item.label ? { label: item.label } : {}),
      ...(item.values ? { values: item.values } : {}),
    }));
    // Auto-adopt missing starter connection types referenced by the template's items.
    const missingStarters = onWorkingIfAny(ctx, (model) => {
      const needed: string[] = [];
      for (const item of items) {
        if (!item.connectionType) continue;
        if (connectionTypeOf(model.elements, item.connectionType)) continue;
        if (starterConnectionType(item.connectionType) && !needed.includes(item.connectionType)) {
          needed.push(item.connectionType);
        }
      }
      return needed;
    }) ?? [];
    for (const designator of missingStarters) {
      const starter = starterConnectionType(designator);
      if (starter) ctx.edit({ type: "save_connection_type", entry: starter } as Command);
    }
    ctx.edit({
      type: "save_catalog_entry",
      entry: {
        type: "load_template",
        key: spec.key,
        name: spec.name,
        description: spec.description ?? "",
        items,
        ...(spec.sourceGroupId ? { sourceGroupId: spec.sourceGroupId } : {}),
      },
      ...(spec.replaces ? { replaces: spec.replaces } : {}),
    } as Command);
    return onWorking(ctx, "building.loadTemplate", (model) => {
      const resolved = resolveLoadTemplate(model.elements, spec.key);
      if (!resolved) throw new ScriptRunError(`Load template "${spec.key}" was not found after saving.`);
      const locator = modelSpaceLocator(model.elements);
      let rolledUp = ZERO_TOTALS;
      for (const id of resolved.linkedLoadIds) {
        const lp = model.elements[id];
        if (lp?.kind === "load_point") rolledUp = addTotals(rolledUp, loadValueOf(model.elements, lp, locator));
      }
      return {
        key: resolved.entry.key,
        name: resolved.entry.name,
        description: resolved.entry.description,
        ...(resolved.entry.sourceGroupId ? { sourceGroupId: resolved.entry.sourceGroupId } : {}),
        itemCount: resolved.entry.items.length,
        perInstance: resolved.bag,
        byService: resolved.byService,
        linkedLoadCount: resolved.linkedLoadCount,
        linkedLoadIds: resolved.linkedLoadIds,
        rolledUp: bagFromTotals(rolledUp),
      };
    });
  },

  /** Lists all `load_template` definitions with live per-instance quantities and rolled-up building totals across linked load points. */
  loadTemplates(ctx: ScriptContext): readonly LoadTemplateSummary[] {
    return onWorking(ctx, "building.loadTemplates", (model) => {
      const locator = modelSpaceLocator(model.elements);
      return readLoadTemplates(model).flatMap((rec) => {
        const resolved = resolveLoadTemplate(model.elements, rec.entry.key);
        if (!resolved) return [];
        let rolledUp = ZERO_TOTALS;
        for (const id of resolved.linkedLoadIds) {
          const lp = model.elements[id];
          if (lp?.kind === "load_point") rolledUp = addTotals(rolledUp, loadValueOf(model.elements, lp, locator));
        }
        return [{
          key: resolved.entry.key,
          name: resolved.entry.name,
          description: resolved.entry.description,
          ...(resolved.entry.sourceGroupId ? { sourceGroupId: resolved.entry.sourceGroupId } : {}),
          itemCount: resolved.entry.items.length,
          perInstance: resolved.bag,
          byService: resolved.byService,
          linkedLoadCount: resolved.linkedLoadCount,
          linkedLoadIds: resolved.linkedLoadIds,
          rolledUp: bagFromTotals(rolledUp),
        }];
      });
    });
  },

  /**
   * Instantiates or updates synced `load_point` instances referencing a `load_template`
   * across run ends, spaces, zones, plan points, parts, or unhosted summary rows.
   * Each instance inherits live template quantities projected to its service/host.
   */
  placeTemplateLoads(ctx: ScriptContext, spec: PlaceTemplateLoadsSpec): PlaceTemplateLoadsResult {
    if (spec.instances.length === 0) throw new ScriptRunError("building.placeTemplateLoads requires at least one instance.");
    const toKernelAnchor = (anchor: TemplateLoadAnchorSpec | undefined): LoadAnchor => {
      if (!anchor || anchor.kind === "none") return { kind: "none" };
      if (anchor.kind === "space") return { kind: "space", id: asElementId(anchor.space) };
      if (anchor.kind === "zone") return { kind: "zone", id: asElementId(anchor.zone) };
      if (anchor.kind === "run_end") return { kind: "run_end", hostId: asElementId(anchor.hostId), port: anchor.port };
      if (anchor.kind === "point") return { kind: "point", levelId: asElementId(levelOf(ctx, anchor.level)), position: planMm(anchor.at, "Template load position") };
      return { kind: "part", partId: asElementId(anchor.partId), ...(anchor.connector ? { connector: anchor.connector } : {}) };
    };
    const toCreate: Array<Record<string, unknown>> = [];
    const ids: string[] = [];
    for (const inst of spec.instances) {
      const id = inst.id ?? ctx.id("lp-tpl");
      ids.push(id);
      const existing = onWorkingIfAny(ctx, (model) => model.elements[id]?.kind === "load_point") === true;
      const count = inst.count !== undefined && inst.count > 1 ? inst.count : undefined;
      if (existing) {
        ctx.edit({
          type: "edit_load_point",
          loadId: id,
          templateKey: spec.template,
          ...(inst.service ? { service: inst.service } : {}),
          ...(count ? { basis: "count", count } : {}),
          ...(inst.servedBy ? { servedBy: inst.servedBy } : {}),
          ...(inst.values ? { values: inst.values } : {}),
          ...(inst.mark ? { mark: inst.mark } : {}),
          ...(inst.note ? { note: inst.note } : {}),
        } as Command);
      } else {
        toCreate.push({
          id,
          anchor: toKernelAnchor(inst.anchor),
          templateKey: spec.template,
          ...(inst.service ? { service: inst.service } : {}),
          ...(count ? { basis: "count", count } : {}),
          ...(inst.servedBy ? { servedBy: inst.servedBy } : {}),
          ...(inst.values ? { values: inst.values } : {}),
          ...(inst.mark ? { mark: inst.mark } : {}),
          ...(inst.note ? { note: inst.note } : {}),
        });
      }
    }
    if (toCreate.length > 0) {
      ctx.edit({ type: "create_load", loads: toCreate } as Command);
    }
    return onWorking(ctx, "building.placeTemplateLoads", (model) => {
      const locator = modelSpaceLocator(model.elements);
      let rolledUp = ZERO_TOTALS;
      const instances = ids.map((id) => {
        const lp = model.elements[id];
        if (lp?.kind !== "load_point") return { id, mark: null, service: null, bag: {} as QuantityBag };
        rolledUp = addTotals(rolledUp, loadValueOf(model.elements, lp, locator));
        return {
          id,
          mark: lp.mark ?? null,
          service: lp.service ?? null,
          bag: loadPointQuantities(model.elements, lp),
        };
      });
      return {
        templateKey: spec.template,
        ids,
        instances,
        rolledUp: bagFromTotals(rolledUp),
      };
    });
  },

  /** Deletes an unused `load_template` from the catalog (refused if any `load_point` still references it). */
  deleteLoadTemplate(ctx: ScriptContext, key: string): void {
    ctx.edit({ type: "delete_catalog_entry", entryType: "load_template", name: key } as Command);
  },
  /** Associative placement for footings: `anchor`, `unanchor`, `supports` and their reads (`supportedBy`, `foundationsOf`, `anchoredTo`, `anchorStatus`, `gridIntersection`). */
  ...foundationAnchors,
};

export interface LoadTemplateItemSpec {
  readonly connectionType?: string;
  readonly count?: number;
  readonly service?: LoadService;
  readonly label?: string;
  readonly values?: QuantityBag;
}

export interface LoadTemplateSpec {
  readonly key: string;
  readonly name: string;
  readonly description?: string;
  readonly items?: readonly LoadTemplateItemSpec[];
  readonly sourceGroupId?: string;
  readonly replaces?: string;
}

export interface LoadTemplateSummary {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly sourceGroupId?: string;
  readonly itemCount: number;
  readonly perInstance: QuantityBag;
  readonly byService: Readonly<Record<string, QuantityBag>>;
  readonly linkedLoadCount: number;
  readonly linkedLoadIds: readonly string[];
  readonly rolledUp: QuantityBag;
}

export type TemplateLoadAnchorSpec =
  | { readonly kind: "none" }
  | { readonly kind: "space"; readonly space: string }
  | { readonly kind: "zone"; readonly zone: string }
  | { readonly kind: "run_end"; readonly hostId: string; readonly port: string }
  | { readonly kind: "point"; readonly level: string; readonly at: PlanPoint }
  | { readonly kind: "part"; readonly partId: string; readonly connector?: string };

export interface TemplateLoadInstanceSpec {
  readonly id?: string;
  readonly anchor?: TemplateLoadAnchorSpec;
  readonly service?: LoadService;
  readonly count?: number;
  readonly servedBy?: string;
  readonly values?: QuantityBag;
  readonly mark?: string;
  readonly note?: string;
}

export interface PlaceTemplateLoadsSpec {
  readonly template: string;
  readonly instances: readonly TemplateLoadInstanceSpec[];
}

export interface PlaceTemplateLoadsResult {
  readonly templateKey: string;
  readonly ids: readonly string[];
  readonly instances: readonly {
    readonly id: string;
    readonly mark: string | null;
    readonly service: string | null;
    readonly bag: QuantityBag;
  }[];
  readonly rolledUp: QuantityBag;
}

/** `building.layers`: an element's material layers, exterior (or top) layer first. */
export interface ElementLayers {
  /** The layer set's id (`project.…` or an add-on's). */
  readonly layerSet: string;
  readonly name: string | null;
  readonly layers: readonly {
    readonly materialId: string;
    /** The material's name; null when this model doesn't have it. */
    readonly material: string | null;
    /** Its surface colour, `#rrggbb` (one an IFC import made has the file's), and opacity, 0 to 1. Null with `material`. */
    readonly color: string | null;
    readonly opacity: number | null;
    readonly thicknessMm: number;
    readonly function: string | null;
  }[];
  /** Which face of a wall its first layer is on, seen from its start to its end. Null: not set (the model finds it from the rooms). */
  readonly exteriorSide: "left" | "right" | null;
  readonly totalMm: number;
  /** The element's own thickness. Null: it states none (a type). */
  readonly thicknessMm: number | null;
  /** How far the layers may be from its thickness: 10 mm, or 2 % of it when that is more. */
  readonly toleranceMm: number | null;
  /** The layers add up to its thickness within `toleranceMm`. Null: it states no thickness. */
  readonly fits: boolean | null;
}

export interface AssemblyThermalInspection {
  readonly elementId: string;
  readonly kind: string;
  readonly name: string;
  readonly typeId?: string;
  readonly typeName?: string;
  readonly thicknessMm?: number;
  readonly materialId?: string;
  readonly material?: {
    readonly id: string;
    readonly name: string;
    readonly category?: string;
    readonly thermalConductivityWPerMK?: number;
    readonly densityKgPerM3?: number;
    readonly specificHeatJPerKgK?: number;
    readonly shgc?: number;
  };
  readonly materialLayerSetId?: string;
  /** R/U of the declared layer set from its layers (null R/U and `missingLayers` when a layer lacks a conductivity). */
  readonly layerSetThermal?: AssemblyThermalSummary;
  readonly boundaryCondition?: string;
  /** Authored on the element or its type; `source: "missing"` when neither authors one (see `effective` for what is used). */
  readonly uValue: ParsedThermalValue;
  readonly rValue: ParsedThermalValue;
  readonly shgc: ParsedThermalValue;
  /** The U/R EnergyPlus gets for an opaque assembly, by the compiler's precedence: authored, layer set, material, or the default. */
  readonly effective?: {
    readonly source: "authored" | "layer_set" | "material" | "default";
    readonly constructionName: string;
    readonly uValueWPerM2K: number;
    /** Air film to air film, m²·K/W. */
    readonly rSiM2KPerW: number;
    readonly heatCapacityJPerM2K: number;
    readonly warnings: readonly string[];
  };
  /** Everything that must be authored before the result is the assembly's own, in words (empty only when nothing is missing). */
  readonly incompleteFields: readonly string[];
}

export interface BuildingSpaceBoundariesReport {
  readonly spaces: readonly SpaceAnalyticalBoundaries[];
  readonly shadingSurfaces: readonly AnalyticalSurface[];
  readonly verticalVoidLinks: readonly VerticalVoidLink[];
  readonly totals: {
    readonly spaceCount: number;
    readonly floorAreaM2: number;
    readonly occupiedFloorAreaM2: number;
    readonly excludedVoidAreaM2: number;
    readonly volumeM3: number;
    readonly exteriorWallGrossAreaM2: number;
    readonly exteriorWallNetAreaM2: number;
    readonly windowAreaM2: number;
    readonly wwr: number;
    readonly watertightCount: number;
    readonly nonConvexCount: number;
  };
}

export interface EnvelopeAuditReport {
  readonly totals: BuildingSpaceBoundariesReport["totals"] & { readonly shadingSurfaceCount: number };
  readonly nonConvexSpaces: readonly {
    readonly spaceId: string;
    readonly spaceNumber: string;
    readonly spaceName: string;
    readonly reflexVertices: readonly ReflexVertex[];
  }[];
  readonly unclosedSpaces: readonly {
    readonly spaceId: string;
    readonly spaceNumber: string;
    readonly spaceName: string;
    readonly reason: "no_outline" | "open_boundary";
  }[];
  readonly ambiguousHeightSpaces: readonly {
    readonly spaceId: string;
    readonly spaceNumber: string;
    readonly spaceName: string;
    readonly fallbackHeightMm: number;
  }[];
  readonly legacyThermalValues: readonly {
    readonly elementId: string;
    readonly surfaceCategory: string;
    readonly field: "uValue" | "rValue" | "shgc";
    readonly originalText: string;
    readonly parsedNumericSi?: number;
  }[];
  readonly openingGeometryIssues: readonly {
    readonly elementId: string;
    readonly hostSurfaceId: string;
    readonly withinHostBounds: boolean;
    readonly overlapsSiblingIds: readonly string[];
  }[];
}

export interface SiteLocationSpec {
  readonly latitudeDeg: number;
  readonly longitudeDeg: number;
  readonly elevation?: Measure;
  readonly timeZoneOffsetHours?: number;
  readonly label?: string;
}

export interface SiteDesignConditionSpec {
  readonly id: string;
  readonly label: string;
  readonly season: "summer" | "winter" | (string & {});
  /** Sizing basis (`"cooling_dry_bulb"`, `"peak_enthalpy"`, `"peak_dew_point"`, `"peak_wet_bulb"`, `"heating_dry_bulb"`, `"custom"`). */
  readonly basis?: "cooling_dry_bulb" | "peak_enthalpy" | "peak_dew_point" | "peak_wet_bulb" | "heating_dry_bulb" | "custom" | (string & {});
  /** Dry-bulb temperature (`units.of("temperature", 94, "degF")` or °C number). */
  readonly dryBulb: Measure | number;
  /** Coincident wet-bulb temperature (`units.of("temperature", 76, "degF")` or °C number). */
  readonly wetBulb?: Measure | number;
  /** Coincident or peak dew-point temperature (`units.of("temperature", 75, "degF")` or °C number). */
  readonly dewPoint?: Measure | number;
  /** Peak or coincident moist-air specific enthalpy (`units.of("specific_enthalpy", 88, "kJ/kg")` or kJ/kg number, 0 °C datum). */
  readonly enthalpy?: Measure | number;
  /** ASHRAE chart value in Btu/lb of dry air (0 °F datum). Omit enthalpy when using this. */
  readonly enthalpyBtuLb?: number;
  /** Coincident relative humidity fraction in [0, 1]. */
  readonly relativeHumidity?: number;
  /** Daily dry-bulb range (`units.of("temperature_delta", 20, "delta_degF")` or K/°C number). */
  readonly dailyRange?: Measure | number;
  readonly month?: number;
  readonly day?: number;
  /** Design wind speed (`units.of("velocity", 7.5, "mph")` or m/s number). */
  readonly windSpeed?: Measure | number;
  readonly windDirectionDeg?: number;
  readonly skyClearness?: number;
}

export interface SetSiteLocationSpec {
  readonly location?: SiteLocationSpec | null;
  readonly climate?: SiteClimateRef | null;
  readonly designConditions?: readonly SiteDesignConditionSpec[] | null;
}

export interface SiteLocationReport {
  readonly trueNorthDeg: number;
  readonly planNorthLabel: string;
  readonly isRotatedFromTrueNorth: boolean;
  readonly elevationMm: number;
  readonly barometricPressurePa: number;
  readonly location?: SiteLocation;
  readonly climate?: SiteClimateRef;
  readonly designConditions: readonly SiteDesignCondition[];
}

/** A placed part: its id, and a route end at one of its connectors (for `routes.along({ from })`). */
export interface PlacedPart {
  readonly id: string;
  connector(connectorId: string): { readonly kind: "part"; readonly partId: string; readonly connectorId: string };
  readonly command: PlacePart;
}

/**
 * Mounts a part flush onto a wall's interior or exterior finish face (`wall_face` host).
 * Local `+Y` faces out of the wall into the room so wall-anchored symbols (receptacles,
 * switches, panels) touch the wall line cleanly without cutting into the wall thickness,
 * and follow automatically whenever the wall moves, stretches, or changes thickness.
 * A type's wall_recess_offset moves its pocket vertically without moving the part.
 */
export interface WallMountSpec {
  /** Wall element id to mount on. */
  readonly wall: string;
  /** Distance along the wall from its start point toward its end. Omit when `at` or `toward` projects onto the wall. */
  readonly along?: Measure;
  /** Which finish face: `1` (left of wall start→end) or `-1` (right). Omit when `toward` or `at` chooses the room side. */
  readonly side?: 1 | -1;
  /** Any point inside the room the device should face (picks `side` automatically, and `along` if omitted and `at` is absent). */
  readonly toward?: PlanPoint;
  /** Extra standoff past the finish face into the room (default 0: flush on the finish face). */
  readonly offset?: Measure;
}

/** A script placing an earlier built-in version (kept readable for models that have it) is told, once, which version the library offers now. */
function noteSupersededType(ctx: ScriptContext, typeId: string): void {
  if (!supersededBuiltinPartTypes().some((t) => t.id === typeId)) return;
  const seen = reportKeys(ctx);
  const key = `superseded:${typeId}`;
  if (seen.has(key)) return;
  seen.add(key);
  const base = typeId.replace(/@\d+$/, "@");
  const current = builtinPartTypes().find((t) => t.id.startsWith(base));
  ctx.report("Earlier part type version", current
    ? `${typeId} is an earlier version kept for models that placed it; the library offers ${current.id}${current.definition.description ? ` (${current.definition.description})` : ""}.`
    : `${typeId} is an earlier version kept for models that placed it.`);
}

export interface PlaceSpec {
  readonly level: string;
  /**
   * The part type to place: one the model has, one this run saved, a
   * built-in library type (`builtin:water-closet-floor@1`, the kernel's and
   * the model's add-ons' part types), or one the host's library supplied for
   * the run (name it in `reads.partTypes`); the kit sends a library type's
   * definition with it.
   */
  readonly type: string;
  /** Inline definition for this type ID. The kernel refuses a conflicting existing definition.
   * For onWall the origin touches the finish face. Keep the body at local Y >= 0,
   * for example a centred box with y equal to half its width. */
  readonly definition?: PlacePart["partType"];
  /** Plan position. Required unless `onWall` names a wall with `along` or `toward`. */
  readonly at?: PlanPoint;
  /**
   * Height of its base above the level (a unit on a roof curb, a heater on a stand, a receptacle at 18" AFF).
   * For a wall cabinet (panelboard, switchboard) at version 2 or 3, the bottom of the enclosure; version 1
   * (`builtin:panelboard-…@1`) drew the enclosure 300 mm above this height.
   */
  readonly height?: Measure;
  readonly rotationDeg?: number;
  readonly mark?: string;
  readonly mount?: PlacePart["mount"];
  readonly values?: NonNullable<PlacePart["values"]>;
  /**
   * Stands on a slab or roof (its id): the part's base follows the slab's top.
   * Over an opening in the slab its footprint decides: a curb whose edge bears
   * on the slab round the opening (a fan over a shaft) stands on it; one with
   * none of the slab under it is flagged as over an opening.
   */
  readonly onSlab?: string;
  /**
   * Height of a curb, stand or rail between the slab (`onSlab`) and the part's base. The base is seated at the
   * slab's top plus this height and the curb is drawn under the part's footprint (`curbMm`). Needs `onSlab`, and
   * replaces `height`. It states how high the part stands. It does not say what holds it up: a stand's strength,
   * anchorage and clearances are the engineer's.
   */
  readonly curb?: Measure;
  /**
   * Mounts flush on a wall finish face (`{ wall, along?, side?, toward?, offset? }`
   * or `"nearest"` to snap `at` to the closest wall on this level). Computes the exact
   * finish-face position and rotation and keeps the part following wall edits.
   */
  readonly onWall?: WallMountSpec | "nearest";
  readonly zone?: string;
  readonly id?: string;
}

/** A catalog member at an authored fixed pose, inside an explicit service zone. */
export interface SubsystemMemberPlacement {
  readonly id: string;
  readonly type: string;
  readonly level: string;
  readonly zone: string;
  readonly at: PlanPoint;
  readonly height: Measure;
  readonly rotationDeg: number;
  readonly mark?: string;
  readonly mount?: PlacePart["mount"];
  readonly values?: PlaceSpec["values"];
}

function resolveWallMount(
  ctx: ScriptContext,
  levelId: string,
  onWall: WallMountSpec | "nearest",
  fallbackAt?: { x: number; y: number },
  maxDistanceMm = 1500,
): { readonly host: Extract<PartHost, { kind: "wall_face" }>; readonly position: { x: number; y: number }; readonly rotationDeg: number } {
  return onWorking(ctx, "equipment.onWall", (model) => {
    if (onWall === "nearest") {
      if (!fallbackAt) throw new ScriptRunError('onWall: "nearest" needs a position (`at`) to snap to a wall face.');
      const hit = nearestWallFace(model, levelId, fallbackAt, { maxDistanceMm });
      if (!hit) throw new ScriptRunError(`No wall found within ${lengthText(maxDistanceMm, unitSystemOf(model))} on level ${levelId} to mount on.`);
      const host: Extract<PartHost, { kind: "wall_face" }> = {
        kind: "wall_face",
        elementId: hit.wallId,
        stationMm: hit.stationMm,
        side: hit.side,
      };
      return { host, position: hit.position, rotationDeg: hit.rotationDeg };
    }
    const raw = model.elements[onWall.wall];
    if (raw?.kind !== "wall") throw new ScriptRunError(`Wall "${onWall.wall}" wasn't found in the model (add walls to \`reads.kinds\` or create the wall first).`);
    const wall: Wall = raw;
    const towardMm = onWall.toward ? planMm(onWall.toward, "Wall mount toward") : undefined;
    const stationRef = fallbackAt ?? towardMm;
    const sideRef = towardMm ?? fallbackAt;
    const stationMm =
      onWall.along !== undefined
        ? mm(onWall.along, "Distance along wall")
        : stationRef
          ? wallStationOf(wall, stationRef).stationMm
          : (() => {
              throw new ScriptRunError(`onWall for wall "${onWall.wall}" needs \`along\`, \`at\`, or \`toward\` to know where along the wall to mount.`);
            })();
    const side: 1 | -1 = onWall.side ?? (sideRef ? wallFaceSideToward(wall, sideRef) : 1);
    const faceOffsetMm = onWall.offset !== undefined ? mm(onWall.offset, "Wall face offset") : 0;
    const frame = wallFaceFrame(wall, stationMm, side, faceOffsetMm);
    const host: Extract<PartHost, { kind: "wall_face" }> = {
      kind: "wall_face",
      elementId: wall.id,
      stationMm: frame.clampedStationMm,
      side,
      ...(faceOffsetMm !== 0 ? { faceOffsetMm } : {}),
    };
    return { host, position: frame.position, rotationDeg: frame.rotationDeg };
  });
}

interface LinkedMountOptions { readonly linkedModelId: string; readonly globalId?: string; readonly toward?: PlanPoint; readonly maxDistance?: Measure }
const LINKED_MOUNT_OPTIONS = knownOptionKeys<LinkedMountOptions>({ linkedModelId: true, globalId: true, toward: true, maxDistance: true });

export const equipment = {
  /** Put placed parts in a named position of their respective types. */
  setPosition(ctx: ScriptContext, partIds: string | readonly string[], position: string): void {
    ctx.edit({ type: "set_part_position", ids: typeof partIds === "string" ? [partIds] : [...partIds], position });
  },
  /** Place a bounded assembly of already-defined native parts; it does not create, guess or route any connection. */
  placeSubsystem(ctx: ScriptContext, members: readonly SubsystemMemberPlacement[]): readonly PlacedPart[] {
    if (members.length < 2 || members.length > 100) throw new ScriptRunError("A subsystem layout needs 2 to 100 authored members.");
    const seen = new Set<string>();
    for (const member of members) {
      if (!member.id.trim() || !member.zone.trim() || !Number.isFinite(member.rotationDeg)) {
        throw new ScriptRunError("Each subsystem member needs an ID, a zone, and finite authored rotation.");
      }
      if (seen.has(member.id) || ctx.model.find(member.id)) throw new ScriptRunError(`Subsystem member "${member.id}" must have a fresh, unique model ID.`);
      seen.add(member.id);
    }
    return members.map((member) => equipment.place(ctx, member));
  },

  /** Review the exact placed parts, connector references and authored route path. Unresolved interfaces are not connected. */
  reviewSubsystem(ctx: ScriptContext, recipe: NativeSubsystemRecipe): NativeSubsystemReceipt {
    return onWorking(ctx, "equipment.reviewSubsystem", (model) => reviewNativeSubsystem(model, recipe));
  },
  /** Review named boundaries between native equipment groups without authoring connections. */
  reviewSubsystemAssembly(ctx: ScriptContext, input: NativeSubsystemAssembly): NativeSubsystemAssemblyReceipt {
    return onWorking(ctx, "equipment.reviewSubsystemAssembly", (model) => reviewNativeSubsystemAssembly(model, input));
  },

  /** Places one part (equipment, a fixture, a device) on a level; connect it with `routes.along({ from: placed.connector("supply") })`. */
  place(ctx: ScriptContext, spec: PlaceSpec): PlacedPart {
    assertKnownOptions(spec, PLACE_OPTIONS, "equipment.place");
    const levelId = levelOf(ctx, spec.level);
    if (spec.onSlab && spec.onWall) throw new ScriptRunError("equipment.place takes either `onSlab` or `onWall`, not both.");
    if (spec.curb !== undefined && !spec.onSlab) throw new ScriptRunError("equipment.place: `curb` is the height above the slab it stands on; pass `onSlab` too.");
    if (spec.curb !== undefined && spec.height) throw new ScriptRunError("equipment.place: `curb` seats the part on its slab, so it takes no `height`. Use one or the other.");
    const rawAt = spec.at ? planMm(spec.at, "Position") : undefined;
    const wallMount = spec.onWall ? resolveWallMount(ctx, levelId, spec.onWall, rawAt) : null;
    const position = wallMount ? wallMount.position : rawAt;
    if (!position) throw new ScriptRunError("equipment.place needs `at` unless `onWall` specifies a wall and station.");
    // The working model when the script has one (it sees types outside the script's reads), else the slice.
    const known = onWorkingIfAny(ctx, (model) => model.elements[spec.type] !== undefined) ?? ctx.model.find(spec.type) !== undefined;
    const libraryDefinition = known ? undefined : (builtinPartType(spec.type)?.definition ?? ctx.model.libraryPart(spec.type));
    if (!known && libraryDefinition) noteSupersededType(ctx, spec.type);
    if (spec.values) {
      const definition = libraryDefinition ?? onWorkingIfAny(ctx, (model) => model.elements[spec.type]) ?? ctx.model.find(spec.type);
      const def = definition && "kind" in definition ? (definition.kind === "part_type" ? definition.definition : undefined) : definition;
      const why = def ? placeValueRefusal(def, spec.type, spec.values) : null;
      if (why) throw new ScriptRunError(why);
    }
    const host: PartHost | undefined = wallMount ? wallMount.host : spec.onSlab ? { kind: "slab", elementId: spec.onSlab } : undefined;
    const rotationDeg = wallMount ? wallMount.rotationDeg : spec.rotationDeg;
    const command: PlacePart = {
      type: "place_part",
      partId: spec.id ?? ctx.id("part"),
      typeId: spec.type,
      ...(spec.definition !== undefined ? { partType: spec.definition } : libraryDefinition ? { partType: libraryDefinition } : {}),
      levelId,
      position,
      ...(spec.height ? { offsetMm: mm(spec.height, "Height") } : {}),
      ...(rotationDeg !== undefined ? { rotationDeg } : {}),
      ...(spec.mark ? { mark: spec.mark } : {}),
      ...(spec.mount ? { mount: spec.mount } : {}),
      ...(spec.values ? { values: spec.values } : {}),
      ...(host ? { host } : {}),
      ...(spec.zone ? { zone: spec.zone } : {}),
    };
    ctx.edit(command);
    const partId = command.partId;
    if (spec.curb !== undefined && host?.kind === "slab") {
      // Seated by the same command the editor uses, so a part over an opening with no slab under it is refused.
      ctx.edit({ type: "set_part_host", ids: [partId], host, curbMm: mm(spec.curb, "Curb height") });
    }
    return { id: partId, connector: (connectorId) => ({ kind: "part", partId, connectorId }), command };
  },

  /**
   * Stands placed parts on a slab or roof (`onSlab`), or takes them off it (`null`), with an optional curb or
   * stand height (`curb`; `null` removes it, absent keeps it). Each part is seated at the slab's top plus its
   * curb (`set_part_host`), keeps its id, mark, connections and connected runs, and is refused over an opening
   * with no slab under it. It states how high a part stands, not what holds it up.
   */
  setHost(ctx: ScriptContext, spec: SetPartHostSpec): void {
    assertKnownOptions(spec, SET_HOST_OPTIONS, "equipment.setHost");
    const ids = placedPartIds(spec.parts);
    if (ids.length === 0) throw new ScriptRunError("equipment.setHost needs at least one part.");
    if (spec.onSlab === null && spec.curb !== undefined && spec.curb !== null) throw new ScriptRunError("equipment.setHost: a curb needs a slab to stand on; pass `onSlab` or drop `curb`.");
    ctx.edit({
      type: "set_part_host",
      ids,
      host: spec.onSlab === null ? null : { kind: "slab", elementId: spec.onSlab },
      ...(spec.curb === undefined ? {} : { curbMm: spec.curb === null ? null : mm(spec.curb, "Curb height") }),
    });
  },

  /**
   * Points placed parts at another part type. Each part stays where it is,
   * with its mark and its connections. The new type supplies the geometry,
   * the parameters and, for electrical equipment, the single-line symbol.
   */
  changeType(ctx: ScriptContext, spec: { readonly parts: string | readonly string[]; readonly type: string }): void {
    const ids = typeof spec.parts === "string" ? [spec.parts] : [...spec.parts];
    if (ids.length === 0) throw new ScriptRunError("equipment.changeType needs at least one part.");
    const command: SetPartType = { type: "set_part_type", partIds: ids, ...partTypeRef(ctx, spec.type, "equipment.changeType") };
    ctx.edit(command);
  },

  /**
   * Gives placed parts a class, or clears it with null (`set_element_class`):
   * the parts named, and every part placed so far of a part type named with
   * `type`. The class is each part's own, so a part placed later is classed
   * again. A class of the structure discipline (`"struct.framing_part"`, the
   * Structural add-on's, for a frame column, base plate, brace rod or purlin
   * drawn as a part) makes the part building structure everywhere at once: it
   * draws under Structure, lists under that class, and `checks.clashes` reads
   * it as an obstacle like a column or beam (a duct through it is still a hard
   * clash; standing in a wall or bolting to the next frame piece is not).
   * Include "part" and "part_type" in reads.kinds to class every part of a type.
   * Returns the ids of the parts it classed.
   */
  setClass(ctx: ScriptContext, spec: SetPartClassSpec): readonly string[] {
    assertKnownOptions(spec, SET_PART_CLASS_OPTIONS, "equipment.setClass");
    if (spec.classId !== null && typeof spec.classId !== "string") throw new ScriptRunError('equipment.setClass needs `classId`: a class id such as "struct.framing_part", or null to clear the class.');
    const named = spec.parts === undefined ? [] : placedPartIds(spec.parts);
    if (named.length === 0 && spec.type === undefined) throw new ScriptRunError("equipment.setClass needs `parts` (placed part ids) or `type` (a part type whose placed parts take the class).");
    const ids = new Set(named);
    onWorking(ctx, "equipment.setClass", (model) => {
      for (const id of ids) {
        const el = model.elements[id];
        if (el?.kind !== "part") {
          throw new ScriptRunError(`equipment.setClass: "${id}" ${el ? `is a ${el.kind.replace(/_/g, " ")}, not a placed part. Class another kind of element with ctx.edit({ type: "set_element_class", elementIds, classId })` : "isn't in the model"}.`);
        }
      }
      if (spec.type === undefined) return;
      const slice = sliceOf(ctx);
      if (slice && !sliceHoldsAll(slice, "part")) {
        throw new ScriptReadError('To class every part of a type, include "part" in reads.kinds or set reads.all to true. To class only selected parts, pass their IDs in parts.');
      }
      if (slice && !model.elements[spec.type] && !sliceHoldsAll(slice, "part_type")) {
        throw new ScriptReadError('The part type is outside this read or missing. Include "part_type" in reads.kinds or its ID in reads.ids.');
      }
      if (model.elements[spec.type]?.kind !== "part_type") throw new ScriptRunError(`equipment.setClass: part type "${spec.type}" isn't in this model. Place a part of it first; the class is each placed part's own.`);
      let found = false;
      for (const el of elementsOfKind(model.elements, "part")) {
        if (el.typeId !== spec.type) continue;
        ids.add(el.id);
        found = true;
      }
      if (!found) throw new ScriptRunError(`equipment.setClass: no part of type "${spec.type}" is placed yet. Place them first; the class is each placed part's own.`);
    });
    const all = [...ids];
    for (const chunk of chunkElementIds(all)) ctx.edit({ type: "set_element_class", elementIds: chunk, classId: spec.classId });
    return all;
  },

  /**
   * Moves placed parts to another level (`set_part_level`). Each keeps its id,
   * type, mark, values, plan position, rotation, its service links and the
   * runs joined to it. `keep: "offset"` (default) keeps its height above the
   * level, so it goes up or down with the level change, and a plumb riser
   * joined to it stretches or shrinks to follow; `keep: "elevation"` keeps
   * where it is in the building and works out its height above the new level.
   * `onSlab` names the slab it stands on at the new level (null: none);
   * left out, its host is kept, and a part that stood on its slab is refused
   * if it wouldn't still stand on it. A level run or fitting joined to it that
   * would have to move with it (and stay on the old level) is refused, naming
   * the connector and the run. One edit, one undo step.
   */
  changeLevel(ctx: ScriptContext, spec: ChangeLevelSpec): ChangedLevel {
    assertKnownOptions(spec, CHANGE_LEVEL_OPTIONS, "equipment.changeLevel");
    const ids = placedPartIds(spec.parts);
    if (ids.length === 0) throw new ScriptRunError("equipment.changeLevel needs at least one part.");
    if (spec.keep !== undefined && spec.keep !== "offset" && spec.keep !== "elevation") {
      throw new ScriptRunError(`equipment.changeLevel keep is "offset" (its height above the level, the default) or "elevation" (where it is in the building), not "${String(spec.keep)}".`);
    }
    const levelId = levelOf(ctx, spec.level);
    const keep = spec.keep ?? "offset";
    // Where each one ends up, read before the edit (a recorder with no model behind it reports none).
    const parts = onWorkingIfAny(ctx, (m) => {
      const to = m.elements[levelId];
      if (to?.kind !== "level") return [];
      return ids.flatMap((id) => {
        const el = m.elements[id];
        if (el?.kind !== "part") throw new ScriptRunError(`equipment.changeLevel: "${id}" ${el ? `is a ${el.kind.replace(/_/g, " ")}, not a placed part` : `wasn't found. Read the parts to move (reads.kinds: ["part"]) or check the id`}.`);
        const from = m.elements[el.levelId];
        if (from?.kind !== "level") throw new ScriptRunError(`equipment.changeLevel: read the source level of "${id}" with reads.levels: true.`);
        const { offsetMm, elevationMm } = positionOnNewLevel(from, to, el.offsetMm, keep);
        return [{ id, fromLevelId: el.levelId as string, offsetMm, elevationMm }];
      });
    }) ?? [];
    ctx.edit({
      type: "set_part_level",
      ids,
      levelId,
      ...(spec.keep !== undefined ? { keep: spec.keep } : {}),
      ...(spec.onSlab !== undefined ? { host: spec.onSlab === null ? null : { kind: "slab" as const, elementId: spec.onSlab } } : {}),
    });
    return { levelId, keep, parts };
  },

  /**
   * Re-hosts one or more existing placed parts flush onto a wall finish face
   * (`wall_face` host) via `set_part_host`, moving and orienting each part onto
   * the finish face so wall-anchored symbols clear the wall thickness and follow
   * future wall edits. Pass `"nearest"` to snap each part to its closest wall.
   */
  hostOnWall(
    ctx: ScriptContext,
    partIds: string | readonly string[],
    onWall: WallMountSpec | "nearest" = "nearest",
    opts: { readonly maxDistance?: Measure } = {},
  ): readonly { readonly partId: string; readonly wallId: string; readonly side: 1 | -1; readonly stationMm: number }[] {
    const ids = typeof partIds === "string" ? [partIds] : [...partIds];
    const maxDistMm = opts.maxDistance ? mm(opts.maxDistance, "Max snap distance") : 1500;
    const mounted: { readonly partId: string; readonly wallId: string; readonly side: 1 | -1; readonly stationMm: number }[] = [];
    for (const partId of ids) {
      const part = onWorking(ctx, "equipment.hostOnWall", (model) => {
        const el = model.elements[partId];
        if (el?.kind !== "part") throw new ScriptRunError(`Part "${partId}" wasn't found in the model.`);
        return el;
      });
      const resolved = resolveWallMount(ctx, part.levelId, onWall, part.position, maxDistMm);
      ctx.edit({ type: "set_part_host", ids: [partId], host: resolved.host, seat: true });
      mounted.push({ partId, wallId: resolved.host.elementId, side: resolved.host.side, stationMm: resolved.host.stationMm });
    }
    return mounted;
  },

  /**
   * Seat existing parts on the closest IFC face in one named link instance.
   * Resolve the batch first so a missed target never hosts an earlier part.
   */
  hostOnLinkedWall(
    ctx: ScriptContext,
    partIds: string | readonly string[],
    opts: LinkedMountOptions,
  ) {
    assertKnownOptions(opts, LINKED_MOUNT_OPTIONS, "equipment.hostOnLinkedWall");
    const ids = typeof partIds === "string" ? [partIds] : partIds;
    if (!ids.length || new Set(ids).size !== ids.length) throw new ScriptRunError("Supply one or more distinct part IDs.");
    if (!opts.linkedModelId?.trim() || (opts.globalId !== undefined && !opts.globalId.trim())) {
      throw new ScriptRunError("Choose a linkedModelId and, optionally, a wall globalId from ctx.model.linkedWalls().");
    }
    const maxDistanceMm = opts.maxDistance === undefined ? 1500 : mm(opts.maxDistance, "Max snap distance");
    if (!Number.isFinite(maxDistanceMm) || maxDistanceMm < 0) throw new ScriptRunError("Max snap distance must be finite and non-negative.");
    const preferred = opts.toward && planMm(opts.toward, "Room side");
    const perLevel = new Map<string, readonly LinkedWallSegment[]>();
    const seats = ids.map(partId => {
      const part = ctx.model.find(partId);
      if (part?.kind !== "part") throw new ScriptRunError(`Read placed part "${partId}" with reads.kinds including "part".`);
      const level = ctx.model.find(part.levelId);
      if (level?.kind !== "level") throw new ScriptRunError(`Read the level of "${partId}" with reads.levels: true.`);
      let walls = perLevel.get(level.id);
      if (!walls) {
        walls = ctx.model.linkedWalls({ levelId: level.id, modelId: opts.linkedModelId }).filter(w =>
          w.linkedModelId === opts.linkedModelId && (opts.globalId === undefined || w.globalId === opts.globalId));
        perLevel.set(level.id, walls);
      }
      const z = level.elevationMm + part.offsetMm;
      const snap = snapToLinkedWallFace(part.position, walls.filter(w => w.baseMm <= z && z < w.topMm),
        { maxDistanceMm, ...(preferred ? { preferRoomSidePoint: preferred } : {}) });
      if (!snap) throw new ScriptRunError(`No linked wall face in "${opts.linkedModelId}" within ${lengthText(maxDistanceMm, onWorkingIfAny(ctx, unitSystemOf))} of "${partId}" at its mounting height. Check the link instance, wall and room side.`);
      return { partId, host: snap.host, distanceMm: snap.distanceMm };
    });
    return seats.map(({ partId, host, distanceMm }) => {
      ctx.edit({ type: "set_part_host", ids: [partId], host, seat: true });
      const { linkedModelId, globalId, side, stationMm } = host;
      return { partId, linkedModelId, globalId, side, stationMm, distanceMm };
    });
  },

  /**
   * Binds switching / lighting control devices (switches, 3-way/4-way pairs, 0-10V dimmers,
   * occupancy or daylight sensors) to the fixtures or controlled receptacles they govern under
   * one switch-leg designation (`"a"`, `"b"`, …) and control wiring protocol.
   */
  controlZone(
    ctx: ScriptContext,
    spec: {
      /** Switch-leg designation letter (`"a"`, `"b"`, `"c"`…). */
      readonly leg: string;
      /** One or more switches, dimmers, occupancy sensors or daylight sensors (multiple switches form 3-way/4-way travelers). */
      readonly controllers: readonly (string | PlacedPart)[];
      /** Fixtures or controlled receptacles governed by this control zone. */
      readonly loads: readonly (string | PlacedPart)[];
      /** Wiring protocol: `"line_voltage"` (default dashed switch leg), `"0-10v"` / `"dali"` / `"low_voltage"` (dash-dot control wiring), or `"wireless"`. */
      readonly protocol?: "line_voltage" | "0-10v" | "dali" | "low_voltage" | "wireless";
      /** Optional emergency lighting mode (`"none"`, `"unswitched"`, or `"switched"` for UL 924 shunt/relay) applied to loads in this zone. */
      readonly emergencyMode?: "none" | "unswitched" | "switched";
    },
  ): void {
    const leg = spec.leg.trim().toLowerCase();
    if (!leg) throw new ScriptRunError("equipment.controlZone needs a non-empty switch-leg designation (e.g. \"a\").");
    if (spec.controllers.length === 0 && spec.loads.length === 0) {
      throw new ScriptRunError("equipment.controlZone needs at least one controller or load.");
    }
    const idOf = (x: string | PlacedPart) => (typeof x === "string" ? x : x.id);
    const PACK_CONTROL_KEYS: Readonly<Record<string, string>> = {
      switch_leg: "electrical.switch_leg",
      control_type: "electrical.control_type",
      emergency_mode: "electrical.control_emergency_mode",
    };
    const applyControlValues = (partId: string, candidate: Record<string, string | number | boolean>): void => {
      const split = onWorkingIfAny(ctx, (m) => {
        const part = m.elements[partId];
        if (!part) throw new ScriptRunError(`equipment.controlZone: element "${partId}" was not found. Make sure "part" is in reads.kinds.`);
        if (part.kind !== "part") throw new ScriptRunError(`equipment.controlZone: "${partId}" is a ${part.kind}, not a placed part.`);
        const pt = m.elements[part.typeId];
        if (pt?.kind !== "part_type") return { instance: candidate, pack: {} as Record<string, string | number | boolean> };
        const allowed = new Set(pt.definition.instanceParams.map((p) => p.name));
        const instance: Record<string, string | number | boolean> = {};
        const pack: Record<string, string | number | boolean> = {};
        for (const [k, v] of Object.entries(candidate)) {
          if (allowed.has(k)) {
            instance[k] = v;
          } else if (PACK_CONTROL_KEYS[k]) {
            pack[PACK_CONTROL_KEYS[k] as string] = v;
          }
        }
        return { instance, pack };
      }) ?? { instance: candidate, pack: {} as Record<string, string | number | boolean> };
      if (Object.keys(split.instance).length === 0 && Object.keys(split.pack).length === 0) {
        throw new ScriptRunError(`equipment.controlZone could not write control parameters to "${partId}".`);
      }
      if (Object.keys(split.instance).length > 0) ctx.edit({ type: "set_parameters", id: partId, scope: "instance", values: split.instance });
      const canWritePackValues = hasSliceFeature(ctx, ELEMENT_TYPES_FEATURE) && hasSliceFeature(ctx, PARTS_PACK_VALUES_FEATURE);
      const needsPackForSwitchLeg = split.instance.switch_leg === undefined && split.pack["electrical.switch_leg"] !== undefined;
      if (Object.keys(split.pack).length > 0 && (canWritePackValues || needsPackForSwitchLeg)) {
        ctx.edit({ type: "set_element_values", elementIds: [partId], values: split.pack });
      }
    };
    // Check all supplies before staging any controller or load edits. The slice
    // may contain a branch link without its source, even if the load is present.
    const loads = spec.loads.map((l) => {
      const id = idOf(l);
      const packState = spec.emergencyMode === undefined ? null : onWorkingIfAny(ctx, (m) => {
        const part = m.elements[id];
        if (part?.kind !== "part") return null;
        const hasPackKeys =
          Object.prototype.hasOwnProperty.call(part.values, "electrical.emergency_mode") ||
          Object.prototype.hasOwnProperty.call(part.values, "electrical.egress_fixture");
        if (!hasPackKeys) return null;
        if (spec.emergencyMode === "none") return { mode: "none" };
        const pt = m.elements[part.typeId];
        const mode = emergencyModeOnEnable(m.elements, part, pt?.kind === "part_type" ? pt.definition : null, (missingId) => {
          throw new ScriptReadError(`equipment.controlZone needs the power supply for "${id}". Add "${missingId}" to reads.ids and run the script again.`);
        });
        return { mode };
      });
      return { id, packState };
    });
    for (const c of spec.controllers) {
      const id = idOf(c);
      applyControlValues(id, { switch_leg: leg, ...(spec.protocol ? { control_type: spec.protocol } : {}) });
    }
    for (const { id, packState } of loads) {
      applyControlValues(id, {
        switch_leg: leg,
        ...(spec.protocol ? { control_type: spec.protocol } : {}),
        ...(spec.emergencyMode !== undefined ? { emergency: spec.emergencyMode !== "none", emergency_mode: spec.emergencyMode } : {}),
      });
      if (packState) {
        ctx.edit({
          type: "set_element_values",
          elementIds: [id],
          values: {
            "electrical.emergency_mode": packState.mode,
            "electrical.egress_fixture": spec.emergencyMode !== "none",
          },
        });
      }
    }
  },
};
