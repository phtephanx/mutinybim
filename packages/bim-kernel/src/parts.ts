import { parameterUnit, fromSI, isLegacyParamUnit, isUnitCode, kindsOfUnit, unitAllowed, LEGACY_PARAM_UNIT_SUFFIXES, LEGACY_PARAM_UNITS, PARAM_UNIT_BINDINGS, toSI, UNITS, type Kind, type UnitBinding, type UnitCode } from "@permitzip/bim-units";
import { rotatePlanVector } from "./geometry";
import { z } from "zod";
import type { ClassId, ParameterDef } from "./registry/types";
import type { Discipline, ParamValue, PartInstance, PartTypeElement, Vec2 } from "./types";
import { dimSchema, PARAM_NAME, type Dim } from "./part-dim";
import { evaluateFormula, FormulaError, formulaNames, parseFormula, PARTS_FORMULA_INVERSE_TRIG_FEATURE, usesInverseTrig } from "./part-model/formula";
import { featureMaterials, modelDims, resolvePartModel } from "./part-model/resolve";
import { apply, boxCorners, modelDims2 } from "./part-model/resolve-2";
import { posePreparedPartModel3, preparePartModel3, resolvePartModel3 } from "./part-model/resolve-3";
import type { DetailLevel } from "./part-model/schema";
import { sizeNameCollision } from "./part-model/types-table";
import { anyPartModelSchema, isPartModel2, isPartModel3, isSolidProgramModel } from "./part-model/schema-3";
import { importedBodyGeometryKey } from "./part-model/bodies";
import { encloseSweptMeshes, escapingRestBounds, foot, largestTurnDeg, MAX_TURN_PER_STEP_DEG, sweepStates, sweptBounds, type RestBounds, type SweepRefusal, type SweepState, type SweptBounds } from "./part-model/motion";
import { bodiesMeshKey, partMeshProvider, partMeshProviderGeneration } from "./part-model/mesh-provider";
import { dimAffine } from "./part-model/affine";
import { float32Ulp } from "./part-model/resolve-common";
import type { PartModel3 } from "./part-model/schema-3";
import type { PartSweep } from "./part-model/clearance";
import type { UnitSystem } from "./display-units";
import { canonicalJson } from "./canonical";
import { PARAM_TEXT_DEFAULT_MAX, PARAM_TEXT_LONG_MAX } from "./text-limits";
import { clearanceZoneIssues, clearanceZonesSchema, partPositionIssues, partPositionsSchema } from "./part-model/clearance";
import { INTAKE_KINDS, type IntakeKind } from "./part-model/intake-hood";
import { mountedGeometry } from "./part-mount";
import { lyingCorners } from "./part-lying";
import { BUILTIN_CONNECTOR_IDS, BUILTIN_SYSTEM_KIND_IDS } from "./services/builtin";
import { isRegistryIdShape, REGISTRY_ID_MAX_LENGTH, REGISTRY_ID_PATTERN } from "./ids";
import { GEOMETRY_PART_MECHANISM_1_FEATURE, partModelSchemaVersion } from "./part-model/schema-3";
import { PARTS_POSITION_VALUES_FEATURE } from "./part-model/clearance";
import { PARTS_SECTIONS_FEATURE, partSectionCurveRefSchema, partSectionIssues, partSectionLinkSchema, partSectionLinksIssues, partSectionSchema } from "./part-model/sections";
import { PARTS_SCHEMATIC_FEATURE, partSchematicIssues, partSchematicSchema } from "./part-model/schematic";

export { dimSchema, type Dim };

/**
 * Part types: any placeable family, in any discipline. A type carries its own
 * parameter schemas, connectors, parametric 3D primitives, plan symbol and tag
 * fields, so nothing in the kernel is specific to ducts, pipes or devices.
 * All lengths are millimetres in the part's local frame: x along the part's
 * facing direction, y to its left, z up from the insertion point.
 */

export const PART_CATEGORIES = [
  "mechanical_equipment",
  "air_terminal",
  "duct_accessory",
  "pipe_accessory",
  "plumbing_fixture",
  "electrical_equipment",
  "electrical_device",
  "lighting_fixture",
  "generic",
] as const;
export type PartCategory = (typeof PART_CATEGORIES)[number];

export const PART_CATEGORY_LABELS: Readonly<Record<PartCategory, string>> = {
  mechanical_equipment: "Mechanical equipment",
  air_terminal: "Air terminals",
  duct_accessory: "Duct accessories",
  pipe_accessory: "Pipe accessories",
  plumbing_fixture: "Plumbing fixtures",
  electrical_equipment: "Electrical equipment",
  electrical_device: "Electrical devices",
  lighting_fixture: "Lighting fixtures",
  generic: "Generic models",
};

const KNOWN_PART_CATEGORIES: ReadonlySet<string> = new Set(PART_CATEGORIES);

export function isKnownPartCategory(category: unknown): category is PartCategory {
  return typeof category === "string" && KNOWN_PART_CATEGORIES.has(category);
}

/**
 * A stored part category as readers take it: any registry-shaped id (a pack's
 * `struct.connection_plate`, a newer peer's `fire_alarm_device`) is kept as
 * stored and behaves as `generic` here (class `gen.generic_model`,
 * `elements/recognise.ts` `partCategoryClass`); `known` is null for it.
 * Writers still take only `PART_CATEGORIES` (`partTypeDefinitionSchema`).
 */
export function readPartCategory(raw: unknown): { readonly stored: string; readonly known: PartCategory | null; readonly behavesAs: PartCategory } | null {
  if (isKnownPartCategory(raw)) return { stored: raw, known: raw, behavesAs: raw };
  return isRegistryIdShape(raw) ? { stored: raw, known: null, behavesAs: "generic" } : null;
}

/** The discipline of a stored category, known or not. */
export function disciplineOfStoredCategory(raw: string): Discipline {
  return disciplineOfCategory(readPartCategory(raw)?.behavesAs ?? "generic");
}

export function disciplineOfCategory(category: PartCategory): Discipline {
  switch (category) {
    case "mechanical_equipment":
    case "air_terminal":
    case "duct_accessory":
      return "mechanical";
    case "pipe_accessory":
    case "plumbing_fixture":
      return "plumbing";
    case "electrical_equipment":
    case "electrical_device":
    case "lighting_fixture":
      return "electrical";
    case "generic":
      return "architecture";
  }
}

/**
 * The unit names v1 part parameters are stored with. The list lives in
 * `@permitzip/bim-units` (`LEGACY_PARAM_UNITS`, each bound 1:1 to a unit code
 * by `PARAM_UNIT_BINDINGS`).
 * @deprecated Read a parameter through `parameterOfParamDef` / `paramUnitBinding` (bim-units kind and unit). Stored records keep these names; never renamed on the wire.
 */
export const PARAM_UNITS = LEGACY_PARAM_UNITS;
/** @deprecated The stored v1 name; the meaning is `paramUnitBinding(unit)`. */
export type ParamUnit = (typeof PARAM_UNITS)[number];

export { PARAM_TEXT_DEFAULT_MAX, PARAM_TEXT_LONG_MAX };

const paramValueSchema = z.union([z.number().finite(), z.string().max(PARAM_TEXT_LONG_MAX), z.boolean()]);

export const paramDefSchema = z.object({
  name: z.string().regex(PARAM_NAME, "lower_snake_case, starting with a letter"),
  label: z.string().min(1).max(80),
  /** `length` values are millimetres; `angle` degrees; `number` values are in `unit`; `material` a material name. */
  kind: z.enum(["number", "length", "angle", "text", "boolean", "choice", "material"]),
  /**
   * A v1 unit name (`"kw"`, `"gpm"`; every stored record) or a bim-units unit
   * code (`"cfs"`, `"kW"`). Readers take either (`paramUnitBinding`); a unit
   * code is written only to peers advertising `PARTS_UNIT_CODES_FEATURE`
   * (part-model/unit-gate.ts) and only on a number parameter (`partTypeIssues`).
   */
  unit: z
    .string()
    .min(1)
    .max(24)
    .refine((u) => isLegacyParamUnit(u) || isUnitCode(u), { message: "a part parameter unit: one of the original unit names or a unit code (kW, L/s, …)" })
    .optional(),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  maxLength: z.number().int().min(1).max(PARAM_TEXT_LONG_MAX).optional(),
  choices: z.array(z.string().min(1).max(80)).min(1).max(50).optional(),
  required: z.boolean().optional(),
  default: paramValueSchema.optional(),
  /** The editor starts this instance input blank; the default still drives geometry when unset. */
  showDefaultAsBlank: z.boolean().optional(),
  /** Computed from other parameters (part-model/formula.ts); such a parameter can't be set by type or instance values. */
  formula: z.string().trim().min(1).max(400).optional(),
});
/**
 * A part parameter as stored in a part type (v1 shape, unchanged on the wire).
 * @deprecated For reading, resolve it to the one parameter definition with `parameterOfParamDef` (a `ParameterDef`: field system kind and unit from bim-units). Writers keep emitting this shape until the part@2 upgrade.
 */
export type ParamDef = z.infer<typeof paramDefSchema>;

/** A part parameter unit as a bim-units kind and unit: a stored v1 name (`"kw"`) or, read ahead of the part@2 upgrade, a unit code (`"kW"`). Null when it is neither. */
export function paramUnitBinding(unit: string | undefined): UnitBinding | null {
  if (unit === undefined) return PARAM_UNIT_BINDINGS.none;
  if (isLegacyParamUnit(unit)) return PARAM_UNIT_BINDINGS[unit];
  if (isUnitCode(unit)) {
    const kind = kindsOfUnit(unit)[0];
    return kind === undefined ? null : { kind, unit };
  }
  return null;
}

/** The stored unit of a numeric input when it can express the requested quantity. */
export function parameterUnitForKind(param: ParamDef | undefined, kind: Kind): UnitCode | undefined {
  if (param?.kind !== "number") return undefined;
  const unit = paramUnitBinding(parameterUnit(param))?.unit;
  return unit && unitAllowed(kind, unit) ? unit : undefined;
}

/**
 * A part parameter as the one parameter definition (`ParameterDef`, the field
 * system's `FieldDef` with a key and binding). Lengths are millimetres, angles
 * degrees, numbers in their stored unit (`storedUnit`), exactly as the model
 * holds them; display goes through bim-units. Kinds and units match the v2
 * schedule columns (`schedules/engine/fields.ts`).
 */
export function parameterOfParamDef(p: ParamDef, scope: "instance" | "type", classes: readonly ClassId[] = []): ParameterDef {
  const path = `param.${p.name}`;
  const base = {
    path,
    key: path,
    label: p.label,
    classes,
    binding: p.formula ? ("formula" as const) : scope,
    writer: p.formula ? { kind: "none" as const, reason: `Calculated by the part: ${p.formula}` } : { kind: "parameter" as const, scope, name: p.name },
    source: "builtin" as const,
    ...(p.min !== undefined || p.max !== undefined || p.choices ? { constraint: { ...(p.min !== undefined ? { min: p.min } : {}), ...(p.max !== undefined ? { max: p.max } : {}), ...(p.choices ? { choices: p.choices } : {}) } } : {}),
  };
  switch (p.kind) {
    case "length":
      return { ...base, valueType: "quantity", kind: "length", unit: "mm", storedUnit: "mm" };
    case "angle":
      return { ...base, valueType: "quantity", kind: "angle", unit: "deg", storedUnit: "deg" };
    case "number": {
      const b = paramUnitBinding(parameterUnit(p)) ?? PARAM_UNIT_BINDINGS.none;
      return { ...base, valueType: "quantity", kind: b.kind, unit: b.unit, storedUnit: b.unit };
    }
    case "boolean":
      return { ...base, valueType: "boolean" };
    case "choice":
      return p.choices ? { ...base, valueType: "choice", choices: p.choices } : { ...base, valueType: "text" };
    case "text":
    case "material":
      return { ...base, valueType: "text" };
  }
}

/** Every parameter of a part type as `ParameterDef`s: type parameters, then instance parameters. */
export function partParameters(def: PartTypeDefinition, classes: readonly ClassId[] = []): ParameterDef[] {
  return [...def.typeParams.map((p) => parameterOfParamDef(p, "type", classes)), ...def.instanceParams.map((p) => parameterOfParamDef(p, "instance", classes))];
}

/**
 * The 1:1 storage conversion for the part@2 upgrade (f-wire's upgrade-on-edit,
 * MIGRATION-PLAN §5.3): a numeric v1 parameter stored in its own unit and the
 * same number in canonical SI. Null for non-numeric parameters. This module
 * never rewrites a stored value.
 */
export function paramStorageConversion(p: ParamDef): { readonly kind: Kind; readonly storedUnit: UnitCode; toSI(value: number): number; fromSI(si: number): number } | null {
  const q = parameterOfParamDef(p, "instance");
  if (q.valueType !== "quantity" || q.kind === undefined || q.storedUnit === undefined) return null;
  const storedUnit = q.storedUnit;
  return { kind: q.kind, storedUnit, toSI: (v) => toSI(v, storedUnit), fromSI: (si) => fromSI(si, storedUnit) };
}

const dim3Schema = z.tuple([dimSchema, dimSchema, dimSchema]);
const dim2Schema = z.tuple([dimSchema, dimSchema]);
const primitiveMaterialSchema = z.string().trim().min(1).max(120).optional();

export const primitiveSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("box"), center: dim3Schema, size: dim3Schema, material: primitiveMaterialSchema }),
  z.object({ kind: z.literal("cylinder"), center: dim3Schema, radius: dimSchema, height: dimSchema, axis: z.enum(["x", "y", "z"]), material: primitiveMaterialSchema }),
  /** A plan profile pushed up from `z` by `height`. */
  z.object({ kind: z.literal("extrusion"), profile: z.array(dim2Schema).min(3).max(64), z: dimSchema, height: dimSchema, material: primitiveMaterialSchema }),
  /**
   * An outline pushed along its own direction `axis` (a railing's level or sloped rail, a raked baluster): as
   * `extrusion` in the frame whose z is `axis`, whose x (`orientedExtrusionFrame`) is level and square across it (+x
   * when `axis` is plumb), and whose y is z × x, all from the part's own point. Straight up, it is an `extrusion`.
   */
  z.object({
    kind: z.literal("oriented_extrusion"),
    profile: z.array(dim2Schema).min(3).max(64),
    z: dimSchema,
    height: dimSchema,
    axis: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]).refine((v) => Math.hypot(...v) > 1e-9, "axis must have a direction"),
    material: primitiveMaterialSchema,
  }),
]);
export type PartPrimitive = z.infer<typeof primitiveSchema>;

const SAFE_VISUAL_ASSET_URI_RE = /^(?:https:\/\/[^\s]+|\/[^\s]+|data:model\/(?:gltf-binary|gltf\+json);base64,[A-Za-z0-9+/=]+)$/;
const ASSET_DIGEST_RE = /^(?:sha384|sha512|sha256):[0-9a-f]{64,128}$/;

/**
 * Optional high-fidelity visual mesh representation (glTF 2.0 / binary GLB with full
 * PBR materials, UVs, and textures) attached beside the part's parametric/clash body.
 * Kept strictly visual: clash checks, schedules, 2D plans, and clearances always read
 * the parametric geometry and connectors.
 */
export const partVisualAssetSchema = z.object({
  format: z.enum(["glb", "gltf"]),
  uri: z.string().min(1).max(2_000_000).regex(SAFE_VISUAL_ASSET_URI_RE, "visualAsset.uri must be https://, relative /..., or base64 data:model/gltf-binary|gltf+json"),
  /** Optional content digest (`sha384:<hex>` / `sha512:<hex>`, or legacy `sha256:<hex>`). */
  digest: z.string().regex(ASSET_DIGEST_RE, "visualAsset.digest must be sha384:<hex>, sha512:<hex>, or sha256:<hex>").optional(),
  /** Uniform scale multiplier applied after converting glTF metres to model millimetres (default 1). */
  scale: z.number().finite().positive().max(1000).optional(),
  /** Local offset in model millimetres `[x, y, z]` in the part's own frame. */
  offsetMm: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]).optional(),
  /** Local Euler rotation in degrees `[rx, ry, rz]` applied in the part's frame. */
  rotationDeg: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]).optional(),
});
export type PartVisualAsset = z.infer<typeof partVisualAssetSchema>;

const symbolUnitsSchema = z.enum(["model", "paper"]);
const symbolPenSchema = z.enum(["thin", "medium", "wide", "heavy"]);
const symbolFillSchema = z.enum(["solid", "mask"]);
const symbolDetailLevelsSchema = z.array(z.enum(["coarse", "medium", "fine"])).min(1).max(3);
/**
 * Optional visibility condition evaluated against a placed part's resolved
 * parameters (`values` merged over `typeValues` and parameter defaults).
 * Lets any part type drive plan symbol graphics (fills, hatches, marks) directly
 * from instance parameters without duplicating types.
 */
export const symbolConditionSchema = z
  .object({
    param: z.string().regex(PARAM_NAME, "lower_snake_case, starting with a letter"),
    equals: paramValueSchema.optional(),
    truthy: z.boolean().optional(),
  })
  .strict();
export type SymbolCondition = z.infer<typeof symbolConditionSchema>;

const symbolCommonShape = {
  /** Coordinate units: "model" (default, mm in model space) or "paper" (annotative mm on paper, scaled by view scale). */
  units: symbolUnitsSchema.optional(),
  /**
   * Minimum plotted paper span (mm) when `units` is "model": at large scales the
   * symbol draws at true model size; when zoomed out so its plotted span would
   * shrink below `minPaperMm`, the whole model-unit symbol scales up uniformly
   * around its origin `(0, 0)` so it stays legible in the field.
   */
  minPaperMm: z.number().positive().max(100).optional(),
  pen: symbolPenSchema.optional(),
  detailLevels: symbolDetailLevelsSchema.optional(),
  /** Keep glyph strokes upright (world-aligned) even when the part is rotated on a wall. */
  upright: z.boolean().optional(),
  /** Show this primitive only when the named parameter matches the condition. */
  when: symbolConditionSchema.optional(),
};

export const symbolSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("rect"), center: dim2Schema, size: dim2Schema, fill: symbolFillSchema.optional(), ...symbolCommonShape }),
  z.object({ kind: z.literal("circle"), center: dim2Schema, radius: dimSchema, fill: symbolFillSchema.optional(), ...symbolCommonShape }),
  z.object({ kind: z.literal("arc"), center: dim2Schema, radius: dimSchema, startDeg: z.number().finite(), sweepDeg: z.number().finite(), ...symbolCommonShape }),
  z.object({ kind: z.literal("line"), from: dim2Schema, to: dim2Schema, ...symbolCommonShape }),
  z.object({ kind: z.literal("polyline"), points: z.array(dim2Schema).min(2).max(64), closed: z.boolean(), fill: symbolFillSchema.optional(), ...symbolCommonShape }),
  z.object({
    kind: z.literal("text"),
    at: dim2Schema,
    text: z.string().min(1).max(40),
    heightMm: z.number().positive().max(1000),
    anchor: z.enum(["start", "middle", "end"]).optional(),
    /** Upright (unrotated) world/paper offset added after placing `at` so subscripts stay cleanly positioned on any rotation. */
    uprightOffset: z.tuple([z.number().finite(), z.number().finite()]).optional(),
    /** Opaque paper-white background mask behind the glyph so crossing linework stays readable. */
    mask: z.boolean().optional(),
    /** Glyph rotation mode: `"upright"` (default, screen-horizontal) or `"with_part"` (turns with the element). */
    orientation: z.enum(["upright", "with_part"]).optional(),
    ...symbolCommonShape,
  }),
]);
export type SymbolPrimitive = z.infer<typeof symbolSchema>;

/** What a port connects to: the connector view of the service registry (services/registry.ts). */
export const CONNECTOR_DOMAINS = BUILTIN_CONNECTOR_IDS;
export type ConnectorDomain = (typeof CONNECTOR_DOMAINS)[number];

/**
 * What a drawn system or a connector carries: the system kind view of the
 * service registry. The round-4 kinds keep their strings and order; the
 * registry's rows (grease waste, indirect waste, fire protection, chilled and
 * heating water) follow and are written only to peers that read them.
 */
export const SYSTEM_KINDS = BUILTIN_SYSTEM_KIND_IDS;
/** The kernel's own system kinds: what its tables (routing rules, graphics, fitting defaults) list exhaustively. */
export type KnownSystemKind = (typeof SYSTEM_KINDS)[number];
/**
 * A stored or written system kind: a built-in one, or any registry id a pack
 * or firm row adds (`civil.storm`). Code that tabulates kinds keys on
 * `KnownSystemKind` and reads an unknown kind through its service row.
 */
export type SystemKind = KnownSystemKind | (string & {});

/**
 * A stored system kind, as readers take it: any id in the registry grammar
 * (`ids.ts`: `grease_waste`, `firm:steam`, `fp.sprinkler_wet`), so a part type
 * saved by a newer peer, a firm or a pack still loads and round-trips; display
 * falls back to the id's raw words. Writers check the id against the registry
 * at command time (services/write-gate.ts).
 */
export const systemKindSchema = z.custom<SystemKind>(isRegistryIdShape, { message: "a system kind is a lower-case registry id (domestic_cold_water, sanitary, fp.sprinkler_wet, …)" });

/** A stored connector domain, read as tolerantly as a system kind (a structural `member` port must not make a part type unreadable). Writers check `connectorDomainIds()`. */
export const connectorDomainSchema = z.custom<ConnectorDomain>(isRegistryIdShape, { message: "a connector domain is a lower-case registry id (duct, pipe, electrical, …)" });

/**
 * Connector-level inputs by parameter key (`plumb.bowl_length`, `param.air_gap`):
 * the one place a new trade input on a port goes, never a new top-level field.
 * Written only to peers advertising `PARTS_CONNECTOR_VALUES_FEATURE`.
 */
export const connectorValuesSchema = z
  .record(z.string().max(REGISTRY_ID_MAX_LENGTH).regex(REGISTRY_ID_PATTERN, "a parameter key (plumb.bowl_length)"), paramValueSchema)
  .refine((v) => Object.keys(v).length <= 40, { message: "at most 40 connector values" });

/** Whether a port acts as a network source, a consuming load, or an inline pass-through. */
export const CONNECTOR_ROLES = ["source", "load", "passthrough"] as const;
export type ConnectorRole = (typeof CONNECTOR_ROLES)[number];

/** Why a placed port is intentionally left unconnected. */
export const CONNECTOR_DISPOSITION_STATUSES = ["open_as_designed", "capped", "future"] as const;
export type ConnectorDispositionStatus = (typeof CONNECTOR_DISPOSITION_STATUSES)[number];

export const connectorDispositionSchema = z.object({
  status: z.enum(CONNECTOR_DISPOSITION_STATUSES),
  reason: z.string().trim().max(240).optional(),
});
export type ConnectorDisposition = z.infer<typeof connectorDispositionSchema>;

export const connectorSchema = z.object({
  id: z.string().min(1).max(40),
  label: z.string().min(1).max(80),
  domain: connectorDomainSchema,
  systemKind: systemKindSchema,
  position: dim3Schema,
  /** Outward direction in the local frame (need not be unit length). */
  direction: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
  shape: z.enum(["rect", "round", "none"]),
  width: dimSchema.optional(),
  height: dimSchema.optional(),
  diameter: dimSchema.optional(),
  /** Design flow (CFM for duct, GPM for pipe, VA for electrical). */
  flow: dimSchema.optional(),
  /** Electrical only. */
  voltage: dimSchema.optional(),
  poles: z.number().int().min(1).max(3).optional(),
  /** Electrical only: the load class demand factors use ("lighting", "receptacle", "kitchen", "motor", "hvac", …). */
  loadClass: z.string().trim().min(1).max(40).optional(),
  /** Electrical only: the load runs 3 hours or more (sized at 125%). */
  continuous: z.boolean().optional(),
  /** Electrical only: a motor's horsepower, so its full-load current comes from the code tables when no load is given. */
  motorHp: dimSchema.optional(),
  /** Which way the system flows through it, seen from the part. */
  flowDirection: z.enum(["in", "out", "bidirectional"]).optional(),
  /** Network role of this port: source (roots a system), load (draws from a system), or passthrough (inline). */
  role: z.enum(CONNECTOR_ROLES).optional(),
  /** True when this type's port is intentionally left unconnected by default (atmospheric relief, open discharge). */
  openAsDesigned: z.boolean().optional(),
  /** Rectangular connectors: the local direction of the width (square to `direction`), completing the connector frame. */
  widthAxis: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]).optional(),
  /** Duct openings to outdoors: the weather hood, louver or screen this type ships with (part-model/intake-hood.ts). A placed part can change it. */
  intake: z.enum(INTAKE_KINDS).optional(),
  /** Connector-level inputs by parameter key (bowl dimensions, an air gap); see `connectorValuesSchema`. */
  values: connectorValuesSchema.optional(),
  /**
   * How the opening is made to join the next piece: an end type an add-on
   * declares (connections/end-types.ts). Read as stored when no add-on in
   * force knows it; written only to peers advertising `CONNECTOR_END_TYPES_FEATURE`.
   */
  endType: z.custom<string>(isRegistryIdShape, { message: "an end type is a lower-case registry id (<pack>.<name>)" }).optional(),
});
export type PartConnector = z.infer<typeof connectorSchema>;

/** A checked class mapping keeps the occurrence and type classifications separate, including an unset occurrence. */
const partExportClassSchema = z.object({
  occurrence: z.string().min(1).max(80).nullable(),
  type: z.string().min(1).max(80),
});
export type PartExportClass = z.infer<typeof partExportClassSchema>;

export const partSourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("builtin"), libraryVersion: z.string().min(1).max(40) }),
  z.object({
    kind: z.literal("revit"),
    familyName: z.string().min(1).max(200),
    typeName: z.string().min(1).max(200),
    /** Revit category as the extractor reported it (e.g. "Air Terminals"). */
    revitCategory: z.string().min(1).max(120),
    /** Where the type came from (project number, file). Never client data in git. */
    origin: z.string().max(200).optional(),
    /** True when no real geometry was available and the box came from the type's bounding box. */
    boundingBoxGeometry: z.boolean(),
  }),
  /** Drafted from a manufacturer's cut sheet (a PDF on a project). */
  z.object({
    kind: z.literal("cut_sheet"),
    fileName: z.string().min(1).max(300),
    /** The project file it was read from, when it was one. */
    fileId: z.string().uuid().optional(),
  }),
  /**
   * Made by a library script (bim-script kit). `key` and `version` name the
   * saved script version that made it; a preview not yet saved has neither.
   * Written only to peers advertising `GEOMETRY_SOLID_PROGRAM_2_FEATURE`.
   */
  z.object({ kind: z.literal("script"), key: z.string().min(1).max(120).optional(), version: z.string().min(1).max(40).optional() }),
  /**
   * Brought in from a linked IFC model (import/): the entity and type name it was, as a box of its extent, and its
   * effective predefined type when the file says one. Only a checked exact generic import opts into
   * retaining the class on export. Other imports and old files carry provenance alone.
   */
  z.object({
    kind: z.literal("ifc"),
    entity: z.string().min(1).max(80),
    predefinedType: z.string().min(1).max(80).optional(),
    exportClass: partExportClassSchema.optional(),
    typeName: z.string().min(1).max(200),
    boundingBoxGeometry: z.literal(true),
  }),
]);

/** A part made to share a filled opening, such as a sill pan or a frame
 * anchor. Store this as a type parameter so the editor, schedules and
 * scripts can all read it. The host and physical fit still need checking. */
export const OPENING_ACCESSORY_PARAM = {
  name: "opening_accessory", label: "Opening accessory", kind: "boolean",
} as const satisfies ParamDef;

export function isOpeningAccessory(def: PartTypeDefinition): boolean {
  const key = OPENING_ACCESSORY_PARAM.name;
  const param = paramNamed(def, key);
  return param?.kind === "boolean" && def.typeParams.includes(param) && (def.typeValues[key] ?? param.default) === true;
}

/** A rectangular pocket at the part station on a wall face. Its
 * explicit type lengths describe the install, never a void for other parts. */
export const WALL_RECESS_PARAMS = [
  { name: "wall_recess_width", label: "Recess width", kind: "length", unit: "mm" },
  { name: "wall_recess_height", label: "Recess height", kind: "length", unit: "mm" },
  { name: "wall_recess_depth", label: "Recess depth", kind: "length", unit: "mm" },
] as const satisfies readonly ParamDef[];

/** Signed local Z from the insertion point to the recess centre. */
export const WALL_RECESS_OFFSET = {
  name: "wall_recess_offset", label: "Recess centre above insertion", kind: "length", unit: "mm", default: 0,
} as const satisfies ParamDef;

export function wallRecessOf(def: PartTypeDefinition) {
  if (def.hosting !== "wall_face") return null;
  const length = ({ name }: typeof WALL_RECESS_PARAMS[number]) => {
    const param = def.typeParams.find(p => p.name === name);
    if (param?.kind !== "length" || param.formula) return null;
    const value = def.typeValues[name] ?? param.default;
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
  };
  const [widthMm, heightMm, depthMm] = WALL_RECESS_PARAMS.map(length);
  if (!widthMm || !heightMm || !depthMm) return null;
  const offset = def.typeParams.find(p => p.name === WALL_RECESS_OFFSET.name);
  if (offset && (offset.kind !== "length" || offset.formula)) return null;
  const offsetMm = offset ? def.typeValues[offset.name] ?? offset.default : 0;
  return typeof offsetMm === "number" && Number.isFinite(offsetMm) ? { widthMm, heightMm, depthMm, offsetMm } : null;
}

/** Default mounting/hosting behavior declared by a part type (discipline-neutral). */
export const PART_HOSTING_MODES = ["free", "wall_face", "ceiling", "floor"] as const;
export type PartHostingMode = (typeof PART_HOSTING_MODES)[number];

export const PARTS_DATUM_FRAMES_FEATURE = "parts:datum_frames";

/** A part-owned datum: authored local point plus an upright orientation, never a face index. */
export const partDatumNameSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,47}$/);
export const partDatumFramesSchema = z.array(z.object({
  name: partDatumNameSchema,
  originMm: dim3Schema,
  yawDeg: z.number().finite().min(-360).max(360),
}).strict()).max(24).refine(frames => new Set(frames.map(f => f.name)).size === frames.length, "Frame names must be unique within a part type");

/** Maximum number of physical connectors on an authored or imported part type, regardless of load capacity. */
export const PART_CONNECTOR_LIMIT = 96;
export const LEGACY_PART_CONNECTOR_LIMIT = 24;
export const PARTS_EXTENDED_CONNECTORS_FEATURE = "parts:extended_connectors";

export const partTypeDefinitionSchema = z.object({
  familyName: z.string().min(1).max(200),
  typeName: z.string().min(1).max(200),
  /** Optional standard AEC Type Mark shared by every instance of this type (e.g. "SD-1", "RG-1", "F1", "WC-1"). */
  typeMark: z.string().trim().max(48).optional(),
  category: z.enum(PART_CATEGORIES),
  description: z.string().max(400).optional(),
  /** Optional placement hosting rule: `"wall_face"` snaps flush onto wall finish faces (+Y into room). */
  hosting: z.enum(PART_HOSTING_MODES).optional(),
  typeParams: z.array(paramDefSchema).max(80),
  typeValues: z.record(z.string(), paramValueSchema),
  instanceParams: z.array(paramDefSchema).max(80),
  connectors: z.array(connectorSchema).max(PART_CONNECTOR_LIMIT),
  /** Simple primitives. May be empty when `model` draws the part. */
  geometry: z.array(primitiveSchema).max(64),
  /** Plan symbol lines. May be empty when `model` draws the part in plans. */
  symbol: z.array(symbolSchema).max(64),
  /** What a tag on this part shows, in order: parameter names, or "mark" / "type_name". */
  tagFields: z.array(z.string().min(1).max(48)).max(8),
  source: partSourceSchema,
  /** A modeled part: the part editor's reference planes, sketches, features and types table (part-model/schema.ts). */
  model: anyPartModelSchema.optional(),
  /** Optional high-fidelity visual glTF/GLB asset rendered in 3D beside the parametric/clash body. */
  visualAsset: partVisualAssetSchema.optional(),
  /** Stable names travel with this definition, independently of its display mesh and type name. */
  datumFrames: partDatumFramesSchema.optional(),
  /** Space the part needs kept clear (service, combustibles, economizer, NEC 110.26 working space); never solid (part-model/clearance.ts). */
  clearances: clearanceZonesSchema.optional(),
  /** Named positions of a part that moves (open, closed, travel) and the space each takes; read like clearances (part-model/clearance.ts). */
  positions: partPositionsSchema.optional(),
  /** Ordered internal sections / sub-components along a flow or assembly path (`parts:sections_1`). */
  sections: z.array(partSectionSchema).max(64).optional(),
  /** Directed internal links between external connectors and internal section ports (`parts:schematic_1`). */
  sectionLinks: z.array(partSectionLinkSchema).max(128).optional(),
  /** Schematic representation (auto-composed cutaway, custom primitives, or hybrid) and external port anchors (`parts:schematic_1`). */
  schematic: partSchematicSchema.optional(),
  /** Named performance curves (inline `PerformanceCurve` or library key) owned by this part type. */
  curves: z.record(z.string().trim().min(1).max(64), partSectionCurveRefSchema).optional(),
  /** Optional operating schedule key referencing a library or model schedule. */
  scheduleKey: z.string().trim().min(1).max(120).optional(),
});
export type PartTypeDefinition = z.infer<typeof partTypeDefinitionSchema>;

/** For reading a stored definition (a firm part, a model's pinned type): the writer schema with any registry-shaped category kept (`readPartCategory`). */
export const storedPartTypeDefinitionSchema = partTypeDefinitionSchema.extend({
  category: z.custom<string>(isRegistryIdShape, { message: "a part category is a lower-case registry id (generic, plumbing_fixture, struct.connection_plate, …)" }),
});
export type StoredPartTypeDefinition = z.infer<typeof storedPartTypeDefinitionSchema>;

export { paramValueSchema };

// ------------------------------------------------------------------ checks

export interface PartIssue {
  /** Clients can offer parameter-specific guidance without parsing the diagnostic text. */
  readonly code?: "unknown_instance_parameter";
  readonly field: string;
  readonly message: string;
}

function dimParams(d: Dim, out: Set<string>): void {
  if (typeof d === "number") return;
  if ("param" in d) {
    out.add(d.param);
    return;
  }
  try {
    formulaNames(parseFormula(d.formula), out);
  } catch (err) {
    // Unparseable formulas are reported by partTypeIssues; here they read nothing.
    if (!(err instanceof FormulaError)) throw err;
  }
}

function drawingDimensions(def: PartTypeDefinition): Dim[] {
  const out: Dim[] = [];
  const each = (dims: readonly Dim[]) => out.push(...dims);
  for (const p of def.geometry) {
    if (p.kind === "box") each([...p.center, ...p.size]);
    else if (p.kind === "cylinder") each([...p.center, p.radius, p.height]);
    else each([...p.profile.flat(), p.z, p.height]);
  }
  for (const s of def.symbol) {
    if (s.kind === "rect") each([...s.center, ...s.size]);
    else if (s.kind === "circle" || s.kind === "arc") each([...s.center, s.radius]);
    else if (s.kind === "line") each([...s.from, ...s.to]);
    else if (s.kind === "polyline") each(s.points.flat());
    else each(s.at);
  }
  return out;
}

/** Writers, the part editor, scripts and the peer feature check must see the
 * same dimensions. A broken link in a service clearance can otherwise silently
 * resolve to zero and remove the space from coordination. */
function visitPartDimensions(def: PartTypeDefinition, visit: (field: string, dim: Dim) => void): void {
  for (const frame of def.datumFrames ?? []) for (const dim of frame.originMm) visit(frame.name, dim);
  for (const c of def.connectors) {
    for (const d of [...c.position, c.width, c.height, c.diameter, c.flow, c.voltage, c.motorHp]) {
      if (d !== undefined) visit(c.id, d);
    }
  }
  if (def.model) for (const d of modelDims(def.model)) visit("model", d);
  for (const d of drawingDimensions(def)) visit("geometry", d);
  for (const zone of [...(def.clearances ?? []), ...(def.positions ?? []).flatMap((p) => p.envelopes)]) {
    for (const d of [zone.depth, zone.width, zone.height, zone.offset]) {
      if (d !== undefined) visit(`clearances.${zone.id}`, d);
    }
  }
  if (def.model && "symbols" in def.model) {
    for (const symbol of def.model.symbols) for (const label of symbol.texts ?? []) {
      for (const d of label.at) visit(symbol.id, d);
    }
  }
}

function referencedParams(def: PartTypeDefinition): Set<string> {
  const out = new Set<string>();
  visitPartDimensions(def, (_field, dim) => dimParams(dim, out));
  return out;
}

/** Every formula in a definition, with where it is, for checking. */
function definitionFormulas(def: PartTypeDefinition): Array<{ field: string; formula: string }> {
  const out: Array<{ field: string; formula: string }> = [];
  for (const p of [...def.typeParams, ...def.instanceParams]) if (p.formula) out.push({ field: p.name, formula: p.formula });
  visitPartDimensions(def, (field, d) => {
    if (typeof d !== "number" && "formula" in d) out.push({ field, formula: d.formula });
  });
  return out;
}

/** A value that fits a parameter definition, or the plain reason it doesn't. */
export function checkParamValue(def: ParamDef, value: ParamValue): string | null {
  switch (def.kind) {
    case "number":
    case "length":
    case "angle":
      if (typeof value !== "number" || !Number.isFinite(value)) return `${def.label} must be a number`;
      if (def.min !== undefined && value < def.min) return `${def.label} must be at least ${def.min}`;
      if (def.max !== undefined && value > def.max) return `${def.label} must be at most ${def.max}`;
      return null;
    case "text":
    case "material": {
      if (typeof value !== "string") return `${def.label} must be text`;
      const limit = def.maxLength ?? PARAM_TEXT_DEFAULT_MAX;
      return value.length <= limit ? null : `${def.label} must be at most ${limit} characters`;
    }
    case "boolean":
      return typeof value === "boolean" ? null : `${def.label} must be yes or no`;
    case "choice":
      if (typeof value !== "string") return `${def.label} must be one of its choices`;
      return def.choices && !def.choices.includes(value) ? `${def.label} must be one of: ${def.choices.join(", ")}` : null;
  }
}

/** Everything wrong with a type definition, beyond its JSON shape. Empty when it is usable. */
/** Why a part type can't be saved, in plain words; lengths in `units` (the model's, `unitSystemOf`), feet and inches without one. */
export function partTypeIssues(def: PartTypeDefinition, units?: UnitSystem): PartIssue[] {
  const issues: PartIssue[] = [];
  const all = [...def.typeParams, ...def.instanceParams];
  const names = new Set<string>();
  for (const p of all) {
    if (names.has(p.name)) issues.push({ field: p.name, message: `Parameter ${p.name} is defined twice` });
    names.add(p.name);
    if (p.kind === "choice" && !p.choices) issues.push({ field: p.name, message: `${p.label} is a choice with no choices` });
    if (isUnitCodeOnly(p.unit) && p.kind !== "number") issues.push({ field: p.name, message: `${p.label} is a ${p.kind} parameter, so it can't take the unit ${p.unit}: only number parameters carry a unit (lengths are millimetres, angles degrees)` });
    if (p.default !== undefined) {
      const why = checkParamValue(p, p.default);
      if (why) issues.push({ field: p.name, message: `Default: ${why}` });
    }
  }
  const typeNames = new Map(def.typeParams.map((p) => [p.name, p]));
  for (const [name, value] of Object.entries(def.typeValues)) {
    const p = typeNames.get(name);
    if (!p) {
      issues.push({ field: name, message: `Type value ${name} has no type parameter` });
      continue;
    }
    const why = checkParamValue(p, value);
    if (why) issues.push({ field: name, message: why });
  }
  for (const p of def.typeParams) {
    if (p.required && def.typeValues[p.name] === undefined && p.default === undefined) {
      issues.push({ field: p.name, message: `${p.label} needs a value` });
    }
  }
  const numeric = new Set(all.filter((p) => p.kind === "number" || p.kind === "length" || p.kind === "angle" || p.kind === "boolean").map((p) => p.name));
  for (const name of referencedParams(def)) {
    if (!numeric.has(name)) issues.push({ field: name, message: names.has(name) ? `Geometry uses ${name}, which is not a number, length, angle or yes/no parameter` : `Geometry uses ${name}, which is not a parameter` });
  }
  for (const { field, formula } of definitionFormulas(def)) {
    try {
      parseFormula(formula);
    } catch (err) {
      issues.push({ field, message: `Formula "${formula}": ${err instanceof Error ? err.message : String(err)}` });
    }
  }
  for (const p of all) {
    if (!p.formula) continue;
    if (p.kind !== "number" && p.kind !== "length" && p.kind !== "angle") issues.push({ field: p.name, message: `${p.label} has a formula, so it must be a number, length or angle` });
    if (def.typeValues[p.name] !== undefined) issues.push({ field: p.name, message: `${p.label} comes from its formula; remove its type value` });
    const cycle = formulaCycle(def, p.name);
    if (cycle) issues.push({ field: p.name, message: `${p.label}'s formula depends on itself (${cycle.join(" → ")})` });
  }
  if (!def.model && def.geometry.length === 0) issues.push({ field: "geometry", message: "The part has no shape: add geometry or a model" });
  if (!def.model && def.symbol.length === 0) issues.push({ field: "symbol", message: "The part has no plan symbol" });
  if (def.model?.planDisplay === "symbol" && def.symbol.length === 0 && !(isSolidProgramModel(def.model) && def.model.symbols.some((s) => s.view === "plan"))) issues.push({ field: "symbol", message: "Plans show only the symbol, but the part has no symbol lines" });
  if (def.model && issues.length === 0) issues.push(...modelIssues(def, units));
  issues.push(...clearanceZoneIssues(def.clearances));
  issues.push(...partPositionIssues(def.positions));
  issues.push(...positionMotionIssues(def, issues.length === 0, units));
  for (const f of def.tagFields) {
    if (f !== "mark" && f !== "type_mark" && f !== "type_name" && !names.has(f)) issues.push({ field: f, message: `Tag field ${f} is not a parameter` });
  }
  const connectorIds = new Set<string>();
  for (const c of def.connectors) {
    if (connectorIds.has(c.id)) issues.push({ field: c.id, message: `Connector ${c.id} is defined twice` });
    connectorIds.add(c.id);
    if (c.shape === "rect" && (c.width === undefined || c.height === undefined)) issues.push({ field: c.id, message: `${c.label} is rectangular but has no width and height` });
    if (c.shape === "round" && c.diameter === undefined) issues.push({ field: c.id, message: `${c.label} is round but has no diameter` });
    if (c.intake && c.domain !== "duct") issues.push({ field: c.id, message: `${c.label} isn't a duct opening, so it can't have a ${c.intake}` });
  }
  issues.push(...partSectionIssues(def.sections, connectorIds, def.curves));
  issues.push(...partSectionLinksIssues(def.sections, def.sectionLinks, connectorIds));
  issues.push(...partSchematicIssues(def.schematic, connectorIds));
  return issues;
}

/** Instance values checked against the type's instance schema; unknown names and bad values are refused. */
/**
 * The electrical connection type a part names (a catalog designator such as
 * "E.05"; connections/catalog). Every part that can carry power accepts it
 * without declaring it, so cut-sheet and engineer-made parts can use the
 * catalog as built-in ones do.
 */
export const CONNECTION_TYPE_PARAM: ParamDef = { name: "connection_type", label: "Connection type", kind: "text" };

/**
 * The utility's available fault current and a transformer's nameplate %Z.
 * Every piece of electrical equipment accepts them without declaring them, so
 * models whose types are already pinned can hold the figures the fault-current
 * check reads (NEC 110.9).
 */
export const AVAILABLE_FAULT_CURRENT_PARAM: ParamDef = { name: "available_fault_current", label: "Available fault current", kind: "number", unit: "a", min: 0 };
export const IMPEDANCE_PCT_PARAM: ParamDef = { name: "impedance_pct", label: "Impedance (%Z)", kind: "number", unit: "percent", min: 0, max: 20 };

function undeclaredEquipmentParam(def: PartTypeDefinition, name: string): ParamDef | undefined {
  if (def.category !== "electrical_equipment") return undefined;
  if (name === AVAILABLE_FAULT_CURRENT_PARAM.name) return AVAILABLE_FAULT_CURRENT_PARAM;
  if (name === IMPEDANCE_PCT_PARAM.name) return IMPEDANCE_PCT_PARAM;
  return undefined;
}

const POWERED_CATEGORIES: ReadonlySet<PartCategory> = new Set(["mechanical_equipment", "air_terminal", "plumbing_fixture", "electrical_device", "lighting_fixture", "generic"]);

export function canNameConnectionType(def: PartTypeDefinition): boolean {
  return def.category !== "electrical_equipment" && (POWERED_CATEGORIES.has(def.category) || def.connectors.some((c) => c.domain === "electrical"));
}

/**
 * What a type's positions say about its parameters: the values a position
 * names must be ones a placed part can hold (so `set_part_position` never
 * writes a value the part ignores), and a sweep must drive a number a placed
 * part can set, inside that parameter's own range, on a part that moves by
 * joints. With `pose` (the type has no other issue) the part is also posed
 * at every state of each sweep, so a range it can't travel is said here and
 * not found later by the coordination check.
 */
function positionMotionIssues(def: PartTypeDefinition, pose: boolean, units: UnitSystem | undefined): PartIssue[] {
  const issues: PartIssue[] = [];
  const byName = new Map(def.instanceParams.map((p) => [p.name, p]));
  for (const p of def.positions ?? []) {
    if (p.values && p.role !== "travel") {
      const named = new Set(Object.keys(p.values));
      const bad = instanceValueIssues(def, p.values).filter((i) => named.has(i.field));
      for (const i of bad) issues.push({ field: `positions.${p.id}.values`, message: `${p.name}: ${i.message}` });
      // The part must be able to stand where the position puts it (a joint inside its limits, every closure closed).
      if (pose && bad.length === 0 && def.model && isPartModel3(def.model)) {
        const at = p.values;
        const first = resolvePartModel(def.model, (d) => resolveDim(def, at, d), { units }).issues[0];
        if (first) issues.push({ field: `positions.${p.id}.values`, message: `${p.name}: the part can't be put there: ${first.message}` });
      }
    }
    if (!p.sweep || p.role !== "travel") continue;
    const field = `positions.${p.id}.sweep`;
    const driver = byName.get(p.sweep.param);
    if (!driver) {
      issues.push({ field, message: `${p.name} sweeps ${p.sweep.param}, which ${def.typeParams.some((t) => t.name === p.sweep?.param) ? "is a type parameter; a sweep drives a parameter each placed part sets" : "isn't a parameter of the part"}` });
      continue;
    }
    if (driver.formula) {
      issues.push({ field, message: `${p.name} sweeps ${driver.label}, which comes from its formula and can't be set; sweep the parameter it reads` });
      continue;
    }
    if (driver.kind !== "number" && driver.kind !== "length" && driver.kind !== "angle") {
      issues.push({ field, message: `${p.name} sweeps ${driver.label}, which isn't a number; a sweep drives a number, a length or an angle` });
      continue;
    }
    const end = [p.sweep.from, p.sweep.to].map((v) => checkParamValue(driver, v)).find((why) => why !== null);
    if (end) {
      issues.push({ field, message: `${p.name}'s sweep goes outside what the parameter allows: ${end}` });
      continue;
    }
    if (p.sweep.reportAs !== undefined) {
      const shown = [...def.instanceParams, ...def.typeParams].find((q) => q.name === p.sweep?.reportAs);
      if (!shown || (shown.kind !== "number" && shown.kind !== "length" && shown.kind !== "angle")) {
        issues.push({ field, message: `${p.name}'s sweep reads as ${p.sweep.reportAs}, which ${shown ? "isn't a number" : "isn't a parameter of the part"}; name a number, a length or an angle the driver feeds` });
        continue;
      }
    }
    if (!def.model || !isPartModel3(def.model)) {
      issues.push({ field, message: `${p.name} has a sweep, and a sweep is worked out from a part's bodies and joints; this part has none. Draw its travel as envelopes, or give the part bodies and joints` });
      continue;
    }
    if (modelShapeParams(def).has(p.sweep.param)) {
      issues.push({ field, message: `${p.name} sweeps ${driver.label}, which changes a body's drawn shape rather than only moving its joints; a sweep drives a joint parameter` });
      continue;
    }
    if (!pose) continue;
    const swept = partSweep(def, {}, p.sweep, "fine", units);
    if ("refusedAt" in swept && !swept.unloaded) issues.push({ field, message: `${p.name} can't be swept: at ${p.sweep.param} = ${Math.round(swept.refusedAt * 1e6) / 1e6}, ${swept.why}` });
  }
  return issues;
}

/** A part taken through a sweep: every tested state, and the box its bodies pass through. */
export interface PartSweepResult {
  readonly states: readonly SweepState[];
  readonly bounds: SweptBounds;
  /**
   * Why the tested states could not certify the travel between them. In this case `bounds` encloses
   * the tested states with sampling padding. Use `reach`, when present, for the whole travel.
   */
  readonly uncertified?: string;
  /**
   * With `uncertified`: a box (the part's frame) that holds the bodies whatever the joints do between tested states, or
   * absent when none can be shown (`uncertifiedReach`). A check reads it as how far the travel can reach.
   */
  readonly reach?: { readonly min: Vec3; readonly max: Vec3 };
}

const dist = (p: Vec3, q: Vec3): number => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

/** Enclose each rigid chain by summing link lengths and bounded slide travel back to the fixed pivot. */
function uncertifiedReach(def: PartTypeDefinition, model: PartModel3, driver: string, values: Readonly<Record<string, ParamValue>>, first: SweepState, bounds: SweptBounds, represented?: RestBounds): { readonly min: Vec3; readonly max: Vec3 } | null {
  const moves = (dims: readonly Dim[]): boolean => paramsOfDims(def, dims).has(driver);
  const jointOf = new Map(model.joints.map((j) => [j.child, j]));
  const posed = new Map(first.joints.map((j) => [j.id, j]));
  const min = [...bounds.min];
  const max = [...bounds.max];
  let drawnMagnitude = 0;
  for (const body of first.bodies) {
    const bodyBounds = represented?.get(body.id) ?? body.drawnBounds;
    if (bodyBounds.length === 0) continue;
    for (const box of bodyBounds) drawnMagnitude = Math.max(drawnMagnitude, ...box.min.map(Math.abs), ...box.max.map(Math.abs));
    // A point on the axis of each moving joint from this body down to the fixed piece, and each slide's travel. Any point
    // on an axis stays put in the bodies either side of it; the one level with the body's middle keeps the sum small.
    const corners = bodyBounds.flatMap((b) => boxCorners(b)).map((c) => apply(body.transform, c));
    const mid = [0, 1, 2].map((a) => corners.reduce((t, c) => t + (c[a] ?? 0), 0) / corners.length) as unknown as Vec3;
    const points: Vec3[] = [];
    let reach = 0;
    for (let j = jointOf.get(body.id), n = 0; j && n <= model.joints.length; j = jointOf.get(j.parent), n++) {
      if (j.kind === "fixed") continue;
      const axis = posed.get(j.id)?.axis;
      if (!axis || moves([j.axis.at.x, j.axis.at.y, j.axis.at.z])) return null;
      if (j.kind === "prismatic") {
        if (!j.limits || moves([j.limits.min, j.limits.max])) return null;
        const now = { ...values, [driver]: first.value };
        reach += Math.abs(resolveDim(def, now, j.limits.max) - resolveDim(def, now, j.limits.min));
      }
      points.push(foot(mid, axis.at, axis.along));
    }
    const near = points[0];
    const base = points[points.length - 1];
    if (!near || !base) continue;
    for (let k = 1; k < points.length; k++) reach += dist(points[k - 1] as Vec3, points[k] as Vec3);
    reach += Math.max(...corners.map((c) => dist(c, near)));
    for (const a of [0, 1, 2] as const) {
      min[a] = Math.min(min[a] ?? Infinity, base[a] - reach);
      max[a] = Math.max(max[a] ?? -Infinity, base[a] + reach);
    }
  }
  const magnitude = Math.max(drawnMagnitude, ...min.map(Math.abs), ...max.map(Math.abs));
  if (!Number.isFinite(Math.fround(magnitude))) return null;
  const pad = 2 * float32Ulp(magnitude);
  return { min: [min[0]! - pad, min[1]! - pad, min[2]! - pad], max: [max[0]! + pad, max[1]! + pad, max[2]! + pad] };
}

/** Certification requires bounded joint travel, fixed axes and stops, and a proof for each closure. */
function sweepTravel(def: PartTypeDefinition, model: PartModel3, driver: string, first: SweepState | undefined, last: SweepState | undefined): string | null {
  const formulas = new Map<string, string>();
  for (const p of [...def.typeParams, ...def.instanceParams]) if (p.formula) formulas.set(p.name, p.formula);
  const moves = (dims: readonly Dim[]): boolean => paramsOfDims(def, dims).has(driver);
  let why: string | null = null;
  for (const j of model.joints) {
    if (j.kind === "fixed") continue;
    if (moves([j.axis.at.x, j.axis.at.y, j.axis.at.z])) why ??= `"${j.name}"'s axis moves as ${driver} does, so a point it turns can move further than its turn says`;
    if (j.limits && moves([j.limits.min, j.limits.max])) why ??= `"${j.name}"'s limits move as ${driver} does, so the travel could pass a stop between two tested states`;
    if (j.value === undefined) continue;
    const shape = dimAffine(j.value, driver, (name) => formulas.get(name));
    if (shape === "fixed" || shape === "line") continue;
    if (shape === "reread") why ??= `"${j.name}"'s ${j.kind === "revolute" ? "angle" : "travel"} reads ${driver} more than once, and in floating point the reads needn't cancel, so it can turn back between two tested states; write (a + b) * ${driver} for a * ${driver} + b * ${driver}`;
    else why ??= `"${j.name}"'s ${j.kind === "revolute" ? "angle" : "travel"} isn't a straight line in ${driver}, so it can turn back or jump between two tested states`;
  }
  // A body the driver moves: its joint reads the driver or is solved, or it rides on such a body.
  const jointOf = new Map(model.joints.map((j) => [j.child, j]));
  const moved = (body: string, seen: number = 0): boolean => {
    const j = jointOf.get(body);
    if (!j || seen > model.joints.length) return false;
    if (j.kind !== "fixed" && (j.value === undefined || moves([j.value, j.axis.at.x, j.axis.at.y, j.axis.at.z]))) return true;
    return moved(j.parent, seen + 1);
  };
  for (const c of model.closures) {
    const points = c.kind === "coincident" ? [c.a.at, c.b.at] : [c.point.at, c.line.at, ...(typeof c.line.along === "string" ? [] : [c.line.along])];
    const movingPoints = moves(points.flatMap((p) => [p.x, p.y, p.z]));
    if (c.solve) {
      const id = c.solve.joints[0];
      const fold = model.joints.find((j) => j.id === id);
      // Fixed geometry and an affine shoulder keep both the solver and its
      // selected branch valid between the two ends. A solved stop would need
      // its own proof, including how the angle is unwrapped into its range.
      if (!movingPoints && c.kind === "on_line" && fold?.kind === "revolute" && !fold.limits &&
          first?.joints.some((j) => j.id === id && j.fixedTrackFold !== undefined) &&
          last?.joints.some((j) => j.id === id && j.fixedTrackFold !== undefined)) continue;
      why ??= `closure "${c.name}" solves joints at the tested states; their travel and limits need a proof between those states`;
      continue;
    }
    const [a, b] = c.kind === "coincident" ? [c.a.body, c.b.body] : [c.point.body, c.line.body];
    if (movingPoints || (a !== b && (moved(a) || moved(b)))) {
      why ??= `closure "${c.name}" is checked at the tested states, but its points can move apart between them`;
    }
  }
  return why;
}

/** At this scale float32 mesh coordinates are spaced 1/64 mm apart or finer. Beyond it, qualify the
 * sweep and omit finite reach: the analytic bounds and the meshes used for clearance can diverge. */
const MAX_SWEEP_COORDINATE_MM = 2 ** 17;

const LARGE_SWEEP_BOUNDS = "body coordinates exceed ±131072 mm, where float32 mesh rounding can affect clearance";

function largePoseCoordinates(states: readonly SweepState[]): string | null {
  const large = (v: number): boolean => !(Math.abs(v) <= MAX_SWEEP_COORDINATE_MM);
  for (const state of states) {
    for (const j of state.joints) {
      if ((j.kind === "prismatic" && large(j.value ?? 0)) || j.axis?.at.some(large)) return "joint coordinates exceed ±131072 mm, where pose rounding can affect clearance";
    }
    for (const b of state.bodies) {
      if (b.transform.slice(12, 15).some(large) || b.drawnBounds.some((box) => box.min.some(large) || box.max.some(large))) return LARGE_SWEEP_BOUNDS;
    }
  }
  return null;
}

/** A turn past a million degrees at a tested state, or null: the bound is in degrees, but the body turns by the angle in radians, and near 1e17° that conversion rounds in steps of about 14°. */
function turnPastMillion(model: PartModel3, states: readonly SweepState[]): string | null {
  for (const s of states) for (const j of s.joints) if (j.kind === "revolute" && j.value !== null && !(Math.abs(j.value) <= 1e6)) return `"${model.joints.find((m) => m.id === j.id)?.name ?? j.id}" turns past a million degrees, where rounding in the angle can't be bounded`;
  return null;
}

const sweepCache = new WeakMap<PartTypeDefinition, Map<string, PartSweepResult | SweepRefusal>>();
const SWEEPS_KEPT_PER_TYPE = 256;

const modelParamNames = new WeakMap<PartTypeDefinition, readonly string[]>();
const shapeParamNames = new WeakMap<PartTypeDefinition, ReadonlySet<string>>();

/** Every parameter `dims` read, directly or transitively through parameter formulas. */
export function paramsOfDims(def: PartTypeDefinition, dims: readonly Dim[]): ReadonlySet<string> {
  const out = new Set<string>();
  const queue: string[] = [];
  const add = (name: string): void => {
    if (out.has(name)) return;
    out.add(name);
    queue.push(name);
  };
  const addFormula = (src: string): void => {
    try {
      for (const name of formulaNames(parseFormula(src))) add(name);
    } catch {
      // A formula that doesn't parse is reported when the type is checked.
    }
  };
  for (const d of dims) {
    if (typeof d === "number") continue;
    if ("param" in d) add(d.param);
    else addFormula(d.formula);
  }
  const formulas = new Map<string, string>();
  for (const p of [...def.typeParams, ...def.instanceParams]) if (p.formula) formulas.set(p.name, p.formula);
  for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
    const formula = formulas.get(name);
    if (formula !== undefined) addFormula(formula);
  }
  return out;
}

/** The parameters a type's model reads, directly or through other parameters' formulas, in a fixed order: all that where its bodies are can depend on. */
function modelParams(def: PartTypeDefinition): readonly string[] {
  const hit = modelParamNames.get(def);
  if (hit) return hit;
  const names = [...paramsOfDims(def, def.model ? modelDims(def.model) : [])].sort();
  modelParamNames.set(def, names);
  return names;
}

/** @internal The parameters a schema 3 model's drawn solids read. A sweep parameter must not be one, so each body moves rigidly without rebuilding its solid. */
export function modelShapeParams(def: PartTypeDefinition): ReadonlySet<string> {
  const hit = shapeParamNames.get(def);
  if (hit) return hit;
  const names = def.model && isPartModel3(def.model) ? paramsOfDims(def, modelDims2(def.model)) : new Set<string>();
  shapeParamNames.set(def, names);
  return names;
}

/** Check that written values can make every travel, including closure feasibility. */
export function partTravelIssue(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>>, units?: UnitSystem): string | null {
  for (const p of def.positions ?? []) {
    if (p.role !== "travel" || !p.sweep) continue;
    const swept = partSweep(def, values, p.sweep, "fine", units);
    // A body this host hasn't loaded says nothing about the values: the check where it is loaded (lint) says it.
    if ("refusedAt" in swept && !swept.unloaded) return `with these values it can't make its ${p.name.toLowerCase()}: at ${p.sweep.param} = ${Math.round(swept.refusedAt * 1e6) / 1e6}, ${swept.why}`;
  }
  return null;
}

/** Validate the standing pose and travels at the values being written. */
export function partValuesIssue(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>>, units?: UnitSystem): string | null {
  const model = def.model;
  if (model && isPartModel3(model)) {
    const first = resolvePartModel(model, (d) => resolveDim(def, values, d), { units }).issues[0];
    if (first) return `with these values it can't stand as they say: ${first.message}`;
  }
  return partTravelIssue(def, values, units);
}

/**
 * A part that moves by joints, posed at every tested value of a sweep (the
 * part's other values as given): where each body is at each state, and the
 * box the bodies pass through, with the bound on what the sampling could
 * miss (`part-model/motion.ts`). A host with a geometry engine also checks
 * the rest mesh bounds of fixed shapes. Kept per type, detail level
 * (one for all levels when the model draws the same at each) and values, so
 * every placed part of a type in the same state shares one run, whichever
 * caller asks; a refusal is kept per units too. A sweep the part can't be taken through (no bodies and joints, a
 * closure that can't close at some value, a joint past its limit) answers
 * with where and why, its lengths in `units` (feet and inches without).
 */
export function partSweep(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>>, sweep: PartSweep, detail: DetailLevel = "fine", units?: UnitSystem): PartSweepResult | SweepRefusal {
  const model = def.model;
  if (!model || !isPartModel3(model)) return { refusedAt: sweep.from, why: `${def.typeName} has no bodies and joints to sweep` };
  // Everything the poses depend on: the range, the detail level, and what each parameter the model reads resolves to at the start of it.
  const resolved: Record<string, ParamValue | null> = {};
  for (const name of modelParams(def)) {
    if (name === sweep.param) continue;
    try {
      resolved[name] = paramValue(def, { ...values, [sweep.param]: sweep.from }, name) ?? null;
    } catch {
      // A formula that fails here fails where the model reads it, and is said there.
      resolved[name] = null;
    }
  }
  // A model with no detail-level features and no imported bodies poses the same at every detail level: one run serves all.
  const detailBlind = !model.features.some((f) => f.kind === "imported" || ("visibility" in f && f.visibility !== undefined));
  // Keep only results for the effective geometry, including a fine mesh used as a fallback.
  const loaded = model.features.flatMap((f) => (f.kind === "imported" ? [importedBodyGeometryKey(f.body, detail)] : []));
  const base = { param: sweep.param, from: sweep.from, to: sweep.to, steps: sweep.steps ?? null, detail: detailBlind ? null : detail, resolved, ...(loaded.length > 0 ? { loaded } : {}), ...(partMeshProvider ? { mesh: partMeshProviderGeneration } : {}) };
  // The units only say a refusal: a sweep that goes through is the same for every caller (the write check, clearance, lint).
  const shared = canonicalJson(base);
  const own = canonicalJson({ ...base, units: units ?? null });
  let kept = sweepCache.get(def);
  const key = kept?.has(shared) ? shared : own;
  const hit = kept?.get(key);
  if (hit) {
    // Most recently used last, so the oldest is the one dropped.
    kept?.delete(key);
    kept?.set(key, hit);
    return hit;
  }
  // A body this host hasn't loaded yet is said, but not kept: once it loads, the same sweep answers. The joints and closures
  // don't need it, so the sweep still goes through the range: a value the mechanism can't make further on is still found.
  let unloaded: SweepRefusal | null = null;
  const shapeParams = modelShapeParams(def);
  const shapeFixed = !shapeParams.has(sweep.param);
  const at: Record<string, ParamValue> = { ...values, [sweep.param]: sweep.from };
  const read = (d: Dim) => resolveDim(def, at, d);
  const options = { detail, units };
  const prepared = shapeFixed ? preparePartModel3(model, read, options) : null;
  const states = sweepStates(sweep, (value) => {
    at[sweep.param] = value;
    const r = prepared ? posePreparedPartModel3(prepared, read, options, false) : resolvePartModel3(model, read, options, false);
    const missing = r.unloaded?.[0];
    if (!r.issues[0] && missing) unloaded ??= { refusedAt: value, why: missing.message, unloaded: true };
    return r.issues[0] ? r.issues[0].message : { bodies: r.bodies ?? [], joints: r.joints ?? [] };
  });
  let out: PartSweepResult | SweepRefusal;
  const turn = "refusedAt" in states ? 0 : largestTurnDeg(states);
  if ("refusedAt" in states) out = states;
  // The joints don't need an unloaded body: a step that turns one too far is said whether or not it is here.
  else if (turn > MAX_TURN_PER_STEP_DEG + 1e-9) out = { refusedAt: sweep.from, why: `a joint turns ${Math.round(turn)}° in one step, and a step may turn a joint a quarter turn at most to stand for the motion between its ends; give the sweep more steps` };
  else if (unloaded) return unloaded;
  else {
    const travel = sweepTravel(def, model, sweep.param, states[0], states.at(-1));
    let large = largePoseCoordinates(states);
    const shapeChange = shapeFixed ? null : `${sweep.param} changes a body's drawn shape between the tested states`;
    let uncertified = shapeChange ?? travel ?? turnPastMillion(model, states) ?? large;
    let represented;
    let meshFailed = false;
    const first = states[0];
    if (!large && first && partMeshProvider && shapeFixed) {
      const drawn = Object.fromEntries([...shapeParams].map((name) => [name, resolved[name] ?? null]));
      try {
        represented = escapingRestBounds(bodiesMeshKey(model, detail, drawn), first.bodies);
      } catch (err) {
        meshFailed = true;
        uncertified ??= `the rest meshes couldn't be bounded: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    const swept = sweptBounds(states, turn, represented);
    if (!swept) out = { refusedAt: sweep.from, why: `${def.typeName} has no solid to sweep` };
    else {
      if ([...swept.min, ...swept.max].some((v) => !(Math.abs(v) <= MAX_SWEEP_COORDINATE_MM))) large ??= LARGE_SWEEP_BOUNDS;
      uncertified ??= large;
      const bounds = !large && shapeFixed && first ? encloseSweptMeshes(swept, first, represented) : swept;
      const reach = uncertified && shapeFixed && !large && !meshFailed && first ? uncertifiedReach(def, model, sweep.param, values, first, bounds, represented) : null;
      out = { states, bounds, ...(uncertified ? { uncertified } : {}), ...(reach ? { reach } : {}) };
    }
  }
  if (!kept) {
    kept = new Map();
    sweepCache.set(def, kept);
  }
  kept.set("refusedAt" in out ? own : shared, out);
  if (kept.size > SWEEPS_KEPT_PER_TYPE) {
    const oldest = kept.keys().next();
    if (!oldest.done) kept.delete(oldest.value);
  }
  return out;
}

/** What a placed part of this type can hold, for a refusal: "it takes a, b" or how to add one. */
function takesText(def: PartTypeDefinition): string {
  const names = def.instanceParams.filter((p) => !p.formula).map((p) => p.name);
  if (names.length === 0) return "it takes no values per placement; add an instance parameter to the type to set one";
  return `it takes ${names.slice(0, 20).join(", ")}${names.length > 20 ? ", …" : ""}; add an instance parameter to the type to set another`;
}

function implicitInstanceParam(def: PartTypeDefinition, name: string): ParamDef | undefined {
  return name === CONNECTION_TYPE_PARAM.name && canNameConnectionType(def) ? CONNECTION_TYPE_PARAM : undeclaredEquipmentParam(def, name);
}

// Pack parameters and element keynotes are checked when written, independently of the part definition.
const externalInstanceValue = (name: string): boolean => PACK_PARAMETER_KEY.test(name) || name === "keynote";

/** Names a library reload actually retires. A value still supported by the
 * category or another owner must survive removal of its explicit declaration. */
export function retiredInstanceParams(before: PartTypeDefinition, after: PartTypeDefinition): ReadonlySet<string> {
  const kept = new Set(after.instanceParams.map((p) => p.name));
  return new Set(before.instanceParams.map((p) => p.name).filter((name) => !kept.has(name) && !externalInstanceValue(name) && !implicitInstanceParam(after, name)));
}

export function instanceValueIssues(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>>): PartIssue[] {
  const byName = new Map(def.instanceParams.map((p) => [p.name, p]));
  const issues: PartIssue[] = [];
  for (const [name, value] of Object.entries(values)) {
    if (externalInstanceValue(name)) continue;
    const p = byName.get(name) ?? implicitInstanceParam(def, name);
    if (!p) {
      const isType = def.typeParams.some((t) => t.name === name);
      issues.push(isType
        ? { field: name, message: `${name} is a type parameter; change it with Edit type` }
        : { field: name, code: "unknown_instance_parameter", message: `${def.typeName} has no parameter ${name} (${takesText(def)})` });
      continue;
    }
    if (p.formula) {
      issues.push({ field: name, message: `${p.label} comes from its formula and can't be set` });
      continue;
    }
    const why = checkParamValue(p, value);
    if (why) issues.push({ field: name, message: why });
  }
  for (const p of def.instanceParams) {
    if (p.required && values[p.name] === undefined && p.default === undefined) issues.push({ field: p.name, message: `${p.label} needs a value` });
  }
  return issues;
}

/** The chain of formula parameters that leads back to `start`, or null. */
function formulaCycle(def: PartTypeDefinition, start: string): string[] | null {
  const byName = new Map([...def.typeParams, ...def.instanceParams].map((p) => [p.name, p]));
  const walk = (name: string, path: string[]): string[] | null => {
    const p = byName.get(name);
    if (!p?.formula) return null;
    let reads: Set<string>;
    try {
      reads = formulaNames(parseFormula(p.formula));
    } catch (err) {
      if (err instanceof FormulaError) return null;
      throw err;
    }
    for (const r of reads) {
      if (r === start) return [...path, r];
      if (path.includes(r)) continue;
      const found = walk(r, [...path, r]);
      if (found) return found;
    }
    return null;
  };
  return walk(start, [start]);
}

/**
 * A modeled part checked for every row of its types table (or its own type
 * values when the table is empty): sketches solve, profiles close, features
 * have depth, formulas evaluate.
 */
function modelIssues(def: PartTypeDefinition, units: UnitSystem | undefined): PartIssue[] {
  const model = def.model;
  if (!model) return [];
  const issues: PartIssue[] = [];
  const clash = def.source.kind === "script" ? null : sizeNameCollision(model.types);
  if (clash) issues.push({ field: "types", message: clash });
  const typeParams = new Map(def.typeParams.map((p) => [p.name, p]));
  const rows = model.types.length > 0 ? model.types : [{ name: def.typeName, values: def.typeValues }];
  for (const row of rows) {
    const label = model.types.length > 0 ? `Type ${row.name}: ` : "";
    let rowOk = true;
    for (const [name, value] of Object.entries(row.values)) {
      const p = typeParams.get(name);
      if (!p) {
        issues.push({ field: name, message: `${label}${name} is not a type parameter` });
        rowOk = false;
        continue;
      }
      const why = p.formula ? `${p.label} comes from its formula` : checkParamValue(p, value);
      if (why) {
        issues.push({ field: name, message: `${label}${why}` });
        rowOk = false;
      }
    }
    if (!rowOk) continue;
    const sized: PartTypeDefinition = { ...def, typeValues: { ...def.typeValues, ...row.values } };
    const resolved = resolvePartModel(model, (d) => resolveDim(sized, {}, d), { units });
    for (const issue of resolved.issues) issues.push({ field: issue.field, message: `${label}${issue.message}` });
  }
  return issues;
}

// ------------------------------------------------------------------ evaluation

const formulaStack: string[] = [];

interface ParamIndex {
  readonly typeParams: readonly ParamDef[];
  readonly instanceParams: readonly ParamDef[];
  readonly typeCount: number;
  readonly instanceCount: number;
  readonly byName: ReadonlyMap<string, ParamDef>;
}

const paramIndexes = new WeakMap<PartTypeDefinition, ParamIndex>();

/**
 * A type's parameter by name (instance parameters win, first of a name wins),
 * a map lookup per type. Rebuilt when either list is replaced or changes
 * length, so a definition drafted in place (cut-sheet builder) never reads stale.
 */
export function paramNamed(def: PartTypeDefinition, name: string): ParamDef | undefined {
  let ix = paramIndexes.get(def);
  if (!ix || ix.typeParams !== def.typeParams || ix.instanceParams !== def.instanceParams || ix.typeCount !== def.typeParams.length || ix.instanceCount !== def.instanceParams.length) {
    const byName = new Map<string, ParamDef>();
    for (const p of def.instanceParams) if (!byName.has(p.name)) byName.set(p.name, p);
    for (const p of def.typeParams) if (!byName.has(p.name)) byName.set(p.name, p);
    ix = { typeParams: def.typeParams, instanceParams: def.instanceParams, typeCount: def.typeParams.length, instanceCount: def.instanceParams.length, byName };
    paramIndexes.set(def, ix);
  }
  return ix.byName.get(name);
}

/** A parameter's effective value: its formula, else instance, then type value, then default. */
export function paramValue(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>>, name: string): ParamValue | undefined {
  const p = paramNamed(def, name);
  if (p?.formula) {
    if (formulaStack.includes(name)) throw new FormulaError(`${p.label}'s formula depends on itself`);
    formulaStack.push(name);
    try {
      return evaluateFormula(parseFormula(p.formula), (n) => numericParam(def, values, n));
    } finally {
      formulaStack.pop();
    }
  }
  if (values[name] !== undefined) return values[name];
  if (def.typeValues[name] !== undefined) return def.typeValues[name];
  return p?.default;
}

/** A parameter as a number for formulas: yes/no read 1 and 0; text and missing values are errors. */
function numericParam(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>>, name: string): number {
  const v = paramValue(def, values, name);
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  const known = [...def.typeParams, ...def.instanceParams].some((p) => p.name === name);
  throw new FormulaError(known ? (v === undefined ? `${name} has no value` : `${name} is text, not a number`) : `${name} is not a parameter`);
}

export function resolveDim(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>>, d: Dim): number {
  if (typeof d === "number") return d;
  if ("formula" in d) return evaluateFormula(parseFormula(d.formula), (n) => numericParam(def, values, n));
  const v = paramValue(def, values, d.param);
  const n = typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : 0;
  return n * (d.scale ?? 1) + (d.add ?? 0);
}

export type Vec3 = readonly [number, number, number];

export type ResolvedPrimitive =
  | { readonly kind: "box"; readonly center: Vec3; readonly size: Vec3; readonly material?: string }
  | { readonly kind: "cylinder"; readonly center: Vec3; readonly radius: number; readonly height: number; readonly axis: "x" | "y" | "z"; readonly material?: string }
  | { readonly kind: "extrusion"; readonly profile: readonly Vec2[]; readonly z: number; readonly height: number; readonly material?: string }
  /**
   * A prism lying along x: its cross-section, in the (y, z) plane, runs from x = `x` for `length`. Only made by
   * `mountedGeometry`, for an upright extrusion stood on its side; never stored. Its own kind (and field names), so
   * every reader says how it draws one instead of drawing it upright by mistake.
   */
  | { readonly kind: "lying_extrusion"; readonly section: readonly LyingPoint[]; readonly x: number; readonly length: number; readonly frame?: PrimitiveFrame; readonly material?: string };

/**
 * A turn of a solid about the part's own point (`lying_extrusion.frame`): the part's point for the solid's own
 * (a, b, c) is a·x + b·y + c·z. Unit, square and right-handed. Absent: the part's own axes.
 */
export interface PrimitiveFrame {
  readonly x: Vec3;
  readonly y: Vec3;
  readonly z: Vec3;
}

/** How near a direction must be to straight up to be it (cosine): an `oriented_extrusion` that close is upright. */
const PLUMB_COS = 1 - 1e-12;

/**
 * The frame an `oriented_extrusion` with this `axis` lies along, as a `lying_extrusion` reads it: its x the push
 * (`axis`), its y the outline's x (level and square across the push, or +x when the push is plumb), its z the outline's
 * y. Null when the push is straight up: then it is an upright extrusion, drawn as one.
 */
export function orientedExtrusionFrame(axis: readonly [number, number, number]): PrimitiveFrame | null {
  const length = Math.hypot(axis[0], axis[1], axis[2]);
  if (!(length > 0) || !Number.isFinite(length)) return null;
  const along: Vec3 = [axis[0] / length, axis[1] / length, axis[2] / length];
  if (along[2] >= PLUMB_COS) return null;
  const plan = Math.hypot(along[0], along[1]);
  const across: Vec3 = plan > 1e-12 ? [-along[1] / plan, along[0] / plan, 0] : [1, 0, 0];
  const up: Vec3 = [along[1] * across[2] - along[2] * across[1], along[2] * across[0] - along[0] * across[2], along[0] * across[1] - along[1] * across[0]];
  return { x: along, y: across, z: up };
}

/** A point of a lying extrusion's cross-section. */
export interface LyingPoint {
  readonly y: number;
  readonly z: number;
}

export type SymbolUnits = "model" | "paper";
export type SymbolPen = "thin" | "medium" | "wide" | "heavy";
export type SymbolFill = "solid" | "mask";

interface ResolvedSymbolCommon {
  readonly units?: SymbolUnits;
  readonly minPaperMm?: number;
  readonly pen?: SymbolPen;
  readonly detailLevels?: readonly ("coarse" | "medium" | "fine")[];
  readonly upright?: boolean;
}

export type ResolvedSymbol =
  | ({ readonly kind: "rect"; readonly center: Vec2; readonly size: Vec2; readonly fill?: SymbolFill } & ResolvedSymbolCommon)
  | ({ readonly kind: "circle"; readonly center: Vec2; readonly radius: number; readonly fill?: SymbolFill } & ResolvedSymbolCommon)
  | ({ readonly kind: "arc"; readonly center: Vec2; readonly radius: number; readonly startDeg: number; readonly sweepDeg: number } & ResolvedSymbolCommon)
  | ({ readonly kind: "line"; readonly from: Vec2; readonly to: Vec2 } & ResolvedSymbolCommon)
  | ({ readonly kind: "polyline"; readonly points: readonly Vec2[]; readonly closed: boolean; readonly fill?: SymbolFill } & ResolvedSymbolCommon)
  | ({ readonly kind: "text"; readonly at: Vec2; readonly text: string; readonly heightMm: number; readonly anchor?: "start" | "middle" | "end"; readonly uprightOffset?: readonly [number, number]; readonly mask?: boolean; readonly orientation?: "upright" | "with_part" } & ResolvedSymbolCommon);

/** Exact rectangular joins from the solid program emitted by PartBuilder.box.
 * Prove both the authored edges and the resolved rectangle. A chorded curve,
 * void, hidden step or pattern must never be upgraded from bounds to material. */
export function resolvedModelBoxes(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>>): ResolvedPrimitive[] | null {
  const model = def.model;
  if (!model || !isPartModel2(model) || def.geometry.length || !model.features.length) return null;
  const sketches = new Map(model.sketches.map(sketch => [sketch.id, sketch]));
  const profiles = new Map(model.profiles.map(profile => [profile.id, profile]));
  for (const feature of model.features) {
    if (feature.kind !== "extrude" || feature.operation !== "join" || feature.visibility) return null;
    const profile = profiles.get(feature.profile);
    if (!profile || profile.holes?.length || profile.outer.edges.length !== 4) return null;
    const sketch = sketches.get(profile.sketch);
    if (!sketch || !profile.outer.edges.every(id => sketch.entities.find(e => e.id === id)?.kind === "line")) return null;
  }
  const resolved = resolvePartModel(model, d => resolveDim(def, values, d), { detail: "fine" });
  if (resolved.issues.length || resolved.unloaded?.length || resolved.program.steps.length !== model.features.length) return null;
  const boxes: ResolvedPrimitive[] = [];
  for (const { op, transform, operation } of resolved.program.steps) {
    if (operation !== "join" || transform || op.kind !== "extrude" || op.loops.length !== 1 ||
        op.frame.uAxis[0] !== 1 || op.frame.vAxis[1] !== 1 || op.frame.normal[2] !== 1 || !(op.end > op.start)) return null;
    const loop = op.loops[0];
    if (loop?.length !== 4) return null;
    const [first, second, opposite, fourth] = loop;
    if (!first || !second || !opposite || !fourth) return null;
    const [x0, y0] = first, [x1, y1] = opposite;
    if (x0 === x1 || y0 === y1 || ![x0, y0, x1, y1].every(Number.isFinite)) return null;
    // The other two corners must complete this diagonal, in either winding.
    const across = second[0] === x1 && second[1] === y0 && fourth[0] === x0 && fourth[1] === y1;
    const along = second[0] === x0 && second[1] === y1 && fourth[0] === x1 && fourth[1] === y0;
    if (!across && !along) return null;
    const [x, y, z] = op.frame.origin;
    boxes.push({ kind: "box", center: [x + (x0+x1)/2, y + (y0+y1)/2, z + (op.start+op.end)/2],
      size: [Math.abs(x1-x0), Math.abs(y1-y0), op.end-op.start] });
  }
  return boxes;
}

export interface ResolvedConnector {
  readonly flowDirection?: PartConnector["flowDirection"];
  readonly id: string;
  readonly label: string;
  readonly domain: ConnectorDomain;
  readonly systemKind: SystemKind;
  readonly position: Vec3;
  readonly direction: Vec3;
  readonly shape: "rect" | "round" | "none";
  readonly width?: number;
  readonly height?: number;
  readonly diameter?: number;
  readonly flow?: number;
  readonly voltage?: number;
  readonly poles?: number;
  readonly loadClass?: string;
  readonly continuous?: boolean;
  readonly motorHp?: number;
  readonly role?: ConnectorRole;
  readonly openAsDesigned?: boolean;
  readonly intake?: IntakeKind;
  /** The connector's stored `values`, as typed (not resolved through parameters). */
  readonly values?: Readonly<Record<string, ParamValue>>;
  /** Its end type as stored (connections/end-types.ts). */
  readonly endType?: string;
}

/**
 * The type's 3D primitives with every parameter resolved, in the local frame.
 * A modeled part answers with one box per solid feature (its bounds), in that
 * feature's material, so footprints, snapping, picking and a stand-in drawing
 * work without the geometry engine; drawing and rendering use the real mesh
 * (part-model/engine.ts).
 */
export function resolveGeometry(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>> = {}): ResolvedPrimitive[] {
  if (def.model) {
    const { forId } = featureMaterials(def.model);
    return resolvePartModel(def.model, (d) => resolveDim(def, values, d)).featureBounds.map((b): ResolvedPrimitive => {
      const material = forId(b.id);
      return {
        kind: "box",
        center: [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2],
        size: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]],
        ...(material ? { material } : {}),
      };
    });
  }
  const r = (d: Dim) => resolveDim(def, values, d);
  const v3 = (t: readonly [Dim, Dim, Dim]): Vec3 => [r(t[0]), r(t[1]), r(t[2])];
  return def.geometry.map((p): ResolvedPrimitive => {
    const mat = p.material !== undefined ? { material: p.material } : {};
    if (p.kind === "box") return { kind: "box", center: v3(p.center), size: v3(p.size), ...mat };
    if (p.kind === "cylinder") return { kind: "cylinder", center: v3(p.center), radius: r(p.radius), height: r(p.height), axis: p.axis, ...mat };
    const profile = p.profile.map(([x, y]) => ({ x: r(x), y: r(y) }));
    if (p.kind === "oriented_extrusion") {
      const frame = orientedExtrusionFrame(p.axis);
      // Pushed straight up, it is the upright extrusion; any other way, the prism along x of its own frame.
      if (!frame) return { kind: "extrusion", profile, z: r(p.z), height: r(p.height), ...mat };
      return { kind: "lying_extrusion", section: profile.map((q) => ({ y: q.x, z: q.y })), x: r(p.z), length: r(p.height), frame, ...mat };
    }
    return { kind: "extrusion", profile, z: r(p.z), height: r(p.height), ...mat };
  });
}

/** True when a symbol primitive's optional `when` condition matches a part's resolved parameters. */
export function symbolConditionMatches(when: SymbolCondition | undefined, def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>>): boolean {
  if (!when) return true;
  let val: ParamValue | undefined = values[when.param];
  if (val === undefined) val = def.typeValues[when.param];
  if (val === undefined) {
    const p = def.instanceParams.find((x) => x.name === when.param) ?? def.typeParams.find((x) => x.name === when.param);
    val = p?.default;
  }
  if (when.equals !== undefined) return val === when.equals;
  if (when.truthy !== undefined) {
    const isTruthy = typeof val === "boolean" ? val : typeof val === "number" ? val !== 0 : typeof val === "string" ? val.trim() !== "" && val.trim().toLowerCase() !== "false" && val.trim().toLowerCase() !== "none" : false;
    return isTruthy === when.truthy;
  }
  return Boolean(val);
}

export function resolveSymbol(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>> = {}): ResolvedSymbol[] {
  const r = (d: Dim) => resolveDim(def, values, d);
  const v2 = (t: readonly [Dim, Dim]): Vec2 => ({ x: r(t[0]), y: r(t[1]) });
  const out: ResolvedSymbol[] = [];
  for (const s of def.symbol) {
    if (!symbolConditionMatches(s.when, def, values)) continue;
    const common: ResolvedSymbolCommon = {
      ...(s.units !== undefined ? { units: s.units } : {}),
      ...(s.minPaperMm !== undefined ? { minPaperMm: s.minPaperMm } : {}),
      ...(s.pen !== undefined ? { pen: s.pen } : {}),
      ...(s.detailLevels !== undefined ? { detailLevels: s.detailLevels } : {}),
      ...(s.upright ? { upright: true } : {}),
    };
    switch (s.kind) {
      case "rect":
        out.push({ kind: "rect", center: v2(s.center), size: v2(s.size), ...(s.fill !== undefined ? { fill: s.fill } : {}), ...common });
        break;
      case "circle":
        out.push({ kind: "circle", center: v2(s.center), radius: r(s.radius), ...(s.fill !== undefined ? { fill: s.fill } : {}), ...common });
        break;
      case "arc":
        out.push({ kind: "arc", center: v2(s.center), radius: r(s.radius), startDeg: s.startDeg, sweepDeg: s.sweepDeg, ...common });
        break;
      case "line":
        out.push({ kind: "line", from: v2(s.from), to: v2(s.to), ...common });
        break;
      case "polyline":
        out.push({ kind: "polyline", points: s.points.map(v2), closed: s.closed, ...(s.fill !== undefined ? { fill: s.fill } : {}), ...common });
        break;
      case "text":
        out.push({
          kind: "text",
          at: v2(s.at),
          text: s.text,
          heightMm: s.heightMm,
          ...(s.anchor !== undefined ? { anchor: s.anchor } : {}),
          ...(s.uprightOffset !== undefined ? { uprightOffset: s.uprightOffset } : {}),
          ...(s.mask ? { mask: true } : {}),
          ...(s.orientation !== undefined ? { orientation: s.orientation } : {}),
          ...common,
        });
        break;
    }
  }
  return out;
}

export function resolveConnectors(def: PartTypeDefinition, values: Readonly<Record<string, ParamValue>> = {}): ResolvedConnector[] {
  const r = (d: Dim | undefined) => (d === undefined ? undefined : resolveDim(def, values, d));
  return def.connectors.map((c) => ({
    id: c.id,
    label: c.label,
    domain: c.domain,
    systemKind: c.systemKind,
    position: [resolveDim(def, values, c.position[0]), resolveDim(def, values, c.position[1]), resolveDim(def, values, c.position[2])],
    direction: c.direction,
    shape: c.shape,
    ...(c.width !== undefined ? { width: r(c.width) } : {}),
    ...(c.height !== undefined ? { height: r(c.height) } : {}),
    ...(c.diameter !== undefined ? { diameter: r(c.diameter) } : {}),
    ...(c.flow !== undefined ? { flow: r(c.flow) } : {}),
    ...(c.flowDirection !== undefined ? { flowDirection: c.flowDirection } : {}),
    ...(c.voltage !== undefined ? { voltage: r(c.voltage) } : {}),
    ...(c.poles !== undefined ? { poles: c.poles } : {}),
    ...(c.loadClass !== undefined ? { loadClass: c.loadClass } : {}),
    ...(c.continuous !== undefined ? { continuous: c.continuous } : {}),
    ...(c.motorHp !== undefined ? { motorHp: r(c.motorHp) } : {}),
    ...(c.role !== undefined ? { role: c.role } : {}),
    ...(c.openAsDesigned !== undefined ? { openAsDesigned: c.openAsDesigned } : {}),
    ...(c.intake !== undefined ? { intake: c.intake } : {}),
    ...(c.values !== undefined ? { values: c.values } : {}),
    ...(c.endType !== undefined ? { endType: c.endType } : {}),
  }));
}

export interface LocalBox {
  readonly min: Vec3;
  readonly max: Vec3;
}

/**
 * A simple solid's plan symbol, as an imported part draws it: an upright extrusion its outline, an upright cylinder its
 * circle, a box or a round bar lying along x or y the rectangle it covers, and an outline pushed along its own
 * direction the outline of everything it covers in plan (the hull of its corners). Fixed numbers only: a parameter's
 * dimension reads as its number.
 */
export function primitivePlanSymbol(solid: PartPrimitive): SymbolPrimitive {
  const n = (d: Dim) => (typeof d === "number" ? d : Number.NaN);
  if (solid.kind === "cylinder" && solid.axis === "z") return { kind: "circle", center: [solid.center[0], solid.center[1]], radius: solid.radius };
  if (solid.kind === "cylinder") {
    // A round bar lying along x or y: the rectangle it covers in plan.
    const [l, d] = [n(solid.height), 2 * n(solid.radius)];
    return { kind: "rect", center: [solid.center[0], solid.center[1]], size: solid.axis === "x" ? [l, d] : [d, l] };
  }
  if (solid.kind === "extrusion") return { kind: "polyline", points: solid.profile.map((p) => [p[0], p[1]]), closed: true };
  if (solid.kind === "oriented_extrusion") {
    const f = orientedExtrusionFrame(solid.axis);
    const [z0, h] = [n(solid.z), n(solid.height)];
    const plan = [z0, z0 + h].flatMap((t) => solid.profile.map(([a, b]): Vec2 => {
      const [u, v] = [n(a), n(b)];
      return f ? { x: t * f.x[0] + u * f.y[0] + v * f.z[0], y: t * f.x[1] + u * f.y[1] + v * f.z[1] } : { x: u, y: v };
    }));
    return { kind: "polyline", points: atMost(planHull(plan), SYMBOL_POLYLINE_MAX), closed: true };
  }
  return { kind: "rect", center: [solid.center[0], solid.center[1]], size: [solid.size[0], solid.size[1]] };
}

/** The most points a symbol polyline holds (`symbolSchema`). */
const SYMBOL_POLYLINE_MAX = 64;

/**
 * A closed outline cut down to `max` corners: the non-extreme corner that adds the least area goes first, again and again (a sloped
 * 64-sided bar's plan hull has 66; remove two shallow bends). Its far ends and full width stay.
 */
function atMost(ring: readonly [number, number][], max: number): [number, number][] {
  const out = [...ring];
  if (out.length <= max) return out;
  // Keep one vertex on each side of the bounding box. Uneven sampling can
  // otherwise make an endpoint the cheapest vertex to remove.
  const keep = new Set<[number, number]>();
  for (const axis of [0, 1] as const) {
    keep.add(out.reduce((a, b) => a[axis] <= b[axis] ? a : b));
    keep.add(out.reduce((a, b) => a[axis] >= b[axis] ? a : b));
  }
  const area = (i: number) => {
    if (keep.has(out[i]!)) return Infinity;
    const [a, b, c] = [out[(i + out.length - 1) % out.length]!, out[i]!, out[(i + 1) % out.length]!];
    return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  };
  while (out.length > max) {
    let least = 0;
    for (let i = 1; i < out.length; i++) if (area(i) < area(least)) least = i;
    out.splice(least, 1);
  }
  return out;
}

/** The convex hull of plan points, counter-clockwise, to a millionth of a millimetre. */
function planHull(points: readonly Vec2[]): [number, number][] {
  const r = (v: number) => Math.round(v * 1e6) / 1e6 + 0;
  const pts = [...new Map(points.map((p) => [`${r(p.x)},${r(p.y)}`, { x: r(p.x), y: r(p.y) }])).values()].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts.map((p) => [p.x, p.y]);
  const turn = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Vec2[]) => {
    const out: Vec2[] = [];
    for (const p of list) {
      while (out.length >= 2 && turn(out[out.length - 2]!, out[out.length - 1]!, p) <= 0) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(pts), ...half([...pts].reverse())].map((p) => [p.x, p.y]);
}

/** Local bounding box of the 3D primitives. */
export function localBounds(prims: readonly ResolvedPrimitive[]): LocalBox {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const grow = (x: number, y: number, z: number) => {
    min[0] = Math.min(min[0] ?? Infinity, x);
    min[1] = Math.min(min[1] ?? Infinity, y);
    min[2] = Math.min(min[2] ?? Infinity, z);
    max[0] = Math.max(max[0] ?? -Infinity, x);
    max[1] = Math.max(max[1] ?? -Infinity, y);
    max[2] = Math.max(max[2] ?? -Infinity, z);
  };
  for (const p of prims) {
    if (p.kind === "box") {
      grow(p.center[0] - p.size[0] / 2, p.center[1] - p.size[1] / 2, p.center[2] - p.size[2] / 2);
      grow(p.center[0] + p.size[0] / 2, p.center[1] + p.size[1] / 2, p.center[2] + p.size[2] / 2);
    } else if (p.kind === "cylinder") {
      const h = p.height / 2;
      const ext: Vec3 = p.axis === "x" ? [h, p.radius, p.radius] : p.axis === "y" ? [p.radius, h, p.radius] : [p.radius, p.radius, h];
      grow(p.center[0] - ext[0], p.center[1] - ext[1], p.center[2] - ext[2]);
      grow(p.center[0] + ext[0], p.center[1] + ext[1], p.center[2] + ext[2]);
    } else if (p.kind === "lying_extrusion") {
      for (const q of lyingCorners(p)) grow(q[0], q[1], q[2]);
    } else {
      for (const q of p.profile) {
        grow(q.x, q.y, p.z);
        grow(q.x, q.y, p.z + p.height);
      }
    }
  }
  if (!Number.isFinite(min[0] ?? Infinity)) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min: [min[0] ?? 0, min[1] ?? 0, min[2] ?? 0], max: [max[0] ?? 0, max[1] ?? 0, max[2] ?? 0] };
}

/** Local plan point → world plan point for a placed part. */
export function partToWorld(part: Pick<PartInstance, "position" | "rotationDeg">, local: Vec2): Vec2 {
  const q = rotatePlanVector(local, part.rotationDeg);
  return { x: part.position.x + q.x, y: part.position.y + q.y };
}

/** Plan footprint corners (world) of a placed part's 3D bounds, for snapping, picking and selection boxes. */
export function partFootprint(type: PartTypeElement, part: PartInstance): Vec2[] {
  const b = localBounds(mountedGeometry(resolveGeometry(type.definition, part.values), part.mount));
  return [
    { x: b.min[0], y: b.min[1] },
    { x: b.max[0], y: b.min[1] },
    { x: b.max[0], y: b.max[1] },
    { x: b.min[0], y: b.max[1] },
  ].map((p) => partToWorld(part, p));
}

/** What a tag on the part reads: its tag fields joined, falling back to mark, typeMark, then type name. */
export function partTagText(type: PartTypeElement, part: PartInstance): string {
  const def = type.definition;
  const parts = def.tagFields
    .map((f) => {
      if (f === "mark") return part.mark || def.typeMark || "";
      if (f === "type_mark") return def.typeMark ?? "";
      if (f === "type_name") return def.typeName;
      const v = paramValue(def, part.values, f);
      if (v === undefined || v === "") return "";
      const p = [...def.instanceParams, ...def.typeParams].find((x) => x.name === f);
      return formatParam(p, v);
    })
    .filter((s) => s.length > 0);
  if (parts.length > 0) return parts.join(" ");
  return part.mark || def.typeMark || def.typeName;
}

const UNIT_SUFFIX: Readonly<Record<ParamUnit, string>> = LEGACY_PARAM_UNIT_SUFFIXES;

/** A stored unit's suffix: the v1 suffix for a v1 name, " <symbol>" for a unit code, nothing for anything else. */
function unitSuffix(unit: string): string {
  if (isLegacyParamUnit(unit)) return UNIT_SUFFIX[unit];
  return isUnitCode(unit) ? ` ${UNITS[unit].symbol}` : "";
}

/**
 * A pack parameter key in a part's `values` (`<pack>.<name>`, a
 * `PARAMETER_SET_POINT` row): beside the type's instance parameters, never one
 * of them (those are bare names). Written only to peers advertising
 * `PARTS_PACK_VALUES_FEATURE`.
 */
export const PACK_PARAMETER_KEY = /^[a-z][a-z0-9_]*\.[a-z0-9][a-z0-9_.]*$/;

/** The protocol feature for part `values` carrying pack parameter keys. */
export const PARTS_PACK_VALUES_FEATURE = "parts:pack_values";

/** The protocol feature for text parameter values exceeding 400 characters (up to 65536). */
export const PARTS_LONG_TEXT_VALUES_FEATURE = "parts:long_text_values";

/** The protocol feature for part parameters stored with a unit code (not a v1 unit name). */
export const PARTS_UNIT_CODES_FEATURE = "parts:unit_codes";

/** A stored unit that is a unit code and not a v1 name (what only `PARTS_UNIT_CODES_FEATURE` peers read). */
export function isUnitCodeOnly(unit: string | undefined): boolean {
  return unit !== undefined && !isLegacyParamUnit(unit) && isUnitCode(unit);
}

/** Human-readable parameter value (lengths in feet-inches; others with their unit). */
export function formatParam(def: ParamDef | undefined, value: ParamValue): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string") return value;
  if (def?.kind === "length") return formatLengthImperial(value);
  if (def?.kind === "angle") return `${Math.round(value * 100) / 100}°`;
  const unit = def ? parameterUnit(def) ?? "none" : "none";
  if (isUnitCode(unit) && kindsOfUnit(unit).includes("power_apparent")) return `${value}${unitSuffix(unit)}`;
  const rounded = Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 100) / 100;
  return `${rounded}${unitSuffix(unit)}`;
}

export function formatLengthImperial(mm: number): string {
  const totalIn = mm / 25.4;
  const sign = totalIn < 0 ? "-" : "";
  const abs = Math.abs(totalIn);
  let ft = Math.floor(abs / 12);
  let inches = Math.round((abs - ft * 12) * 4) / 4;
  if (inches >= 12) {
    ft += 1;
    inches = 0;
  }
  if (ft === 0) return `${sign}${inches}"`;
  return inches === 0 ? `${sign}${ft}'-0"` : `${sign}${ft}'-${inches}"`;
}

/**
 * The definition's group name (the editor's "part name"; the type name is the
 * size). The schema field keeps a legacy name until its data migration; new
 * code reads and writes it only through these helpers.
 */
type LegacyGroupField = "familyName";
export type PartDefinitionFields = Omit<PartTypeDefinition, LegacyGroupField>;

/** A definition's fields without its group name (agents and the editor send the name separately). */
export const partDefinitionFieldsSchema = partTypeDefinitionSchema.omit({ familyName: true });

export function partGroupName(def: PartTypeDefinition): string {
  return def.familyName;
}

/** A definition from a group name and the rest of its fields. */
export function partDefinition(groupName: string, fields: PartDefinitionFields): PartTypeDefinition {
  return { ...fields, familyName: groupName };
}

/** A copy of a definition with a new group name. */
export function withPartGroupName(def: PartTypeDefinition, name: string): PartTypeDefinition {
  return { ...def, familyName: name };
}

/** Every formula a part type stores, wherever it is (parameters, connectors, geometry, symbol, model): the strings a peer must evaluate to read it. */
export function storedFormulas(def: PartTypeDefinition): string[] {
  return definitionFormulas(def).map((entry) => entry.formula);
}

/**
 * The protocol features a peer must read to take this part type as stored,
 * beyond those every peer has. A model server sends a part type only to a
 * page that reads them all; a writer refuses to store one while a connected
 * peer doesn't (`services/write-gate.ts`).
 */
export function partTypeProtocolFeatures(def: PartTypeDefinition): string[] {
  const out: string[] = [];
  if (def.connectors.length > LEGACY_PART_CONNECTOR_LIMIT) out.push(PARTS_EXTENDED_CONNECTORS_FEATURE);
  if (storedFormulas(def).some(usesInverseTrig)) out.push(PARTS_FORMULA_INVERSE_TRIG_FEATURE);
  if (def.model && partModelSchemaVersion(def.model) === 3) out.push(GEOMETRY_PART_MECHANISM_1_FEATURE);
  if (def.positions?.some((p) => p.values !== undefined || p.sweep !== undefined)) out.push(PARTS_POSITION_VALUES_FEATURE);
  if ((def.sections && def.sections.length > 0) || (def.curves && Object.keys(def.curves).length > 0) || def.scheduleKey) {
    out.push(PARTS_SECTIONS_FEATURE);
  }
  if (
    (def.sectionLinks && def.sectionLinks.length > 0) ||
    def.schematic !== undefined ||
    def.sections?.some((s) => s.schematic !== undefined || (s.ports && s.ports.length > 0))
  ) {
    out.push(PARTS_SCHEMATIC_FEATURE);
  }
  return out;
}
