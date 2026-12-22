import { openEndValueRefusal } from "../connections/open-end-values";
import { z } from "zod";
import { canonicalJson } from "../canonical";
import { finish, guard, refuse, type AuthoredWrite, type ExecuteResult } from "../command-core";
import { fineLengthText, lengthText, unitSystemOf } from "../display-units";
import { roundVec } from "../geometry";
import { activeClassRegistry } from "../registry";
import { builtinRegistry } from "../registry/builtin";
import { recognizes } from "../registry/recognition";
import { kindRowOf } from "../kinds/rows";
import { sectionOutlineBox } from "./member-section";
import { catalogueSectionOf, incompatibleSection, memberCatalogues } from "./member-catalogue";
import { componentHeightRefusal, keepsOwnHeight, roundedComponentHeightMm, storedComponentHeightMm } from "./component-box";
import { withPackParameters } from "../fields/pack-parameters";
import { PACK_PARAMETER_KEY, PARAM_TEXT_DEFAULT_MAX, PARAM_TEXT_LONG_MAX, PARTS_LONG_TEXT_VALUES_FEATURE, PARTS_PACK_VALUES_FEATURE } from "../parts";
import { KEYNOTE_FIELD } from "../annotation/keynotes";
import { isKernelMaterialValueKey, validateKernelMaterialValue } from "../materials";
import { applyTextReplaces, textReplaceOpsSchema } from "../annotation/text-patch";
import "../part-model/unit-gate";
import "./discipline-gate";
import "./class-refresh";
import "../routing/pipe/materials";
import { ELEMENT_ID_MAX_LENGTH, REGISTRY_ID_MAX_LENGTH, REGISTRY_ID_PATTERN } from "../ids";
import { TrackedReader, requireKind } from "../model";
import { PLACEMENT_MAX_HOLES, PLACEMENT_MAX_OFFSET_MM, PLACEMENT_MAX_POINTS, type GeometricPlacement } from "../placement/geometric";
import { areaOf, lineCentreline, pathEnd } from "../placement/geometric-math";
import { planRings } from "../placement/plan-rings";
import { areaHolesProblem } from "../placement/area-holes";
import { tiedHeightMm, topTieOf, topTieRow, withTiedHeight } from "../placement/top-tie";
import { surfaceBindingWords, surfaceBoundPlacement } from "../placement/surface-bind";
import "../placement/surface-follow";
import "../placement/anchor-follow";
import { anchorCommandSchemas, executeAnchorCommand, isAnchorCommand } from "../placement/anchor-commands";
import { elementTypeSize, starterElementType, starterTypeRecord } from "./starter-types";
import { SLABS_EDGE_THICKENING_FEATURE, WALLS_END_ATTACHMENT_FEATURE, WALLS_TOP_CONSTRAINT_FEATURE } from "../contract-features";
import { EDGE_THICKENINGS_MAX, edgeThickeningDimensionProblem, readSlabEdgeThickenings, rebindEdgeThickenings, runFromStoredEdges } from "../placement/slab-edge-thickening";
import { executeLineEndCommand, isLineEndCommand, lineEndCommandSchemas } from "../joins/end-commands";
import { currentSchemaVersion } from "../schema-version/registry";
import { draftElements, elementsOfKind } from "../store";
import { strictCommands } from "../strict-commands";
import { GLOBAL_PARTITION } from "../partition";
import { voidAboveWallTop } from "../hosting/voids";
import { OPENING_CUT_KEYS, OPENING_SHAPE_KEY, OPENING_SILL_KEY, OPENING_VOID_ROW, hasOpeningCut, hostLineOf, openingCutValuesProblem, openingHoleProblem, openingHoleSpan, openingSillMm, openingWallFit, roundOpening } from "../hosting/rows";
import { hostedIds } from "../qto/hosted";
import { asElementId, KNOWN_LOCK_STATES, type BimElement, type Component, type ElementId, type ElementTypeElement, type ElementTypeSize, type ModelState, type Opening, type ParamValue, type PartInstance, type SlabEdgeThickening, type Vec2 } from "../types";
import { coreElementName, ELEMENT_CORE_KINDS, ELEMENT_TYPES_FEATURE, elementCoreWritable, elementName, peerReads, isClassifiedElement, isCoreElement, type ClassifiedElement, type CoreElement, type ElementCoreKind } from "./feature";
import { checkedKindPlacement, checkSurfaceBindings, createCommandSchemas, executeCreateCommand, isCreateCommand, surfaceBindingSchema, toBinding } from "./create";
import { withLockChange } from "./lock";
import { upgradeToElementCore } from "./upgrade";
import { sectionParameterDetailedBy, sectionParameterFor } from "./section-parameter-point";
import { ELEMENTS_LINKED_COPY_FEATURE } from "../reference-geometry/linked-copy-feature";

/**
 * Typed-element commands: set an element's class, type, values or geometric
 * placement, and lock or unlock it. Building and structure kinds only (walls,
 * slabs, openings, rooms, grids, columns, beams, components); parts keep
 * their own commands. Each writes the record at the current schema version,
 * so the edit and the quiet upgrade land as one change, and refuses while the
 * model server doesn't store element-core fields yet.
 */

const idSchema = z.string().min(1).max(ELEMENT_ID_MAX_LENGTH);
const vec2Schema = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
const paramKey = z.string().max(REGISTRY_ID_MAX_LENGTH).regex(REGISTRY_ID_PATTERN, "a parameter key (zz.section, material.layer_set)");
const paramValue = z.union([z.number().finite(), z.string().max(PARAM_TEXT_LONG_MAX), z.boolean()]);
/** One element edit (`set_element_values`, `set_element_type`, locks) names at most this many elements; a caller with more sends several. */
export const MAX_ELEMENT_IDS_PER_EDIT = 500;
const MAX_IDS = MAX_ELEMENT_IDS_PER_EDIT;
const MAX_POINTS = PLACEMENT_MAX_POINTS;

const lateral = z.enum(["left", "center", "right"]);
const vertical = z.enum(["top", "center", "bottom"]);
const offset = z.number().finite().min(-PLACEMENT_MAX_OFFSET_MM).max(PLACEMENT_MAX_OFFSET_MM);

export const geometricPlacementSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("point"),
      levelId: idSchema,
      position: vec2Schema,
      offsetMm: offset,
      rotationDeg: z.number().finite().min(-3600).max(3600),
      topLevelId: idSchema.optional(),
      topOffsetMm: offset.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("line"),
      levelId: idSchema,
      start: vec2Schema,
      end: vec2Schema,
      startOffsetMm: offset,
      endOffsetMm: offset,
      lateral,
      vertical,
      rollDeg: z.number().finite().min(-360).max(360).optional(),
      topLevelId: idSchema.optional(),
      topOffsetMm: offset.optional(),
      /** The top runs to a surface over the line instead of a level (never with topLevelId). The height follows it. */
      topSurface: surfaceBindingSchema.optional(),
      /** The base stands on a surface under the line; the start and end offsets are then worked out from it. */
      baseSurface: surfaceBindingSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("path"),
      levelId: idSchema,
      start: vec2Schema,
      segments: z
        .array(z.discriminatedUnion("kind", [z.object({ kind: z.literal("line"), to: vec2Schema }).strict(), z.object({ kind: z.literal("arc"), to: vec2Schema, bulge: z.number().finite().min(-1e3).max(1e3) }).strict()]))
        .min(1)
        .max(MAX_POINTS),
      startStationMm: z.number().finite().optional(),
      profile: z.array(z.object({ stationMm: z.number().finite(), elevationMm: offset }).strict()).max(MAX_POINTS).optional(),
      offsetMm: offset,
      lateral,
    })
    .strict(),
  z
    .object({
      kind: z.literal("area"),
      levelId: idSchema,
      outline: z.array(vec2Schema).min(3).max(MAX_POINTS),
      holes: z.array(z.array(vec2Schema).min(3).max(MAX_POINTS)).max(PLACEMENT_MAX_HOLES).optional(),
      offsetMm: offset,
      vertical,
      spanDirectionDeg: z.number().finite().min(-360).max(360).optional(),
      slope: z.object({ directionDeg: z.number().finite(), rise: z.number().finite().min(-10).max(10) }).strict().optional(),
    })
    .strict(),
]);

export const elementCommandSchemas = strictCommands([
  z.object({
    type: z.literal("set_element_class"),
    elementIds: z.array(idSchema).min(1).max(MAX_IDS),
    /** A class id (`zz.partition`); null clears an explicit class so recognition answers again. */
    classId: z.string().max(REGISTRY_ID_MAX_LENGTH).regex(REGISTRY_ID_PATTERN, "a class id (arch.wall, zz.partition)").nullable(),
  }),
  z.object({
    type: z.literal("set_element_type"),
    elementIds: z.array(idSchema).min(1).max(MAX_IDS),
    /** A type element in this model; null clears it. */
    typeId: idSchema.nullable(),
  }),
  z.object({
    type: z.literal("set_element_values"),
    elementIds: z.array(idSchema).min(1).max(MAX_IDS),
    /** By parameter key; null removes the value. Optional when `textReplace` is given. */
    values: z.record(paramKey, paramValue.nullable()).refine((v) => Object.keys(v).length <= 80, { message: "at most 80 values" }).optional(),
    /** Targeted find-and-replace on existing string parameter values without resending them whole. */
    textReplace: z.record(paramKey, textReplaceOpsSchema).refine((v) => Object.keys(v).length <= 80, { message: "at most 80 textReplace entries" }).optional(),
  }),
  z.object({
    type: z.literal("set_element_placement"),
    elementId: idSchema,
    /** Null clears the placement; the flat fields stay where they are. */
    placement: geometricPlacementSchema.nullable(),
    /** A kind with a height (a wall, a column, furniture or casework): its height when the placement ties no top level. A tied top sets the height itself. */
    heightMm: z.number().positive().max(100_000).optional(),
  }),
  z.object({
    type: z.literal("set_wall_end_attachment"),
    wallId: idSchema,
    end: z.enum(["start", "end"]),
    /** The intended counterpart. Null clears only this end. Neither wall moves. */
    target: z.object({ wallId: idSchema, part: z.enum(["start", "end", "face"]) }).strict().nullable(),
  }),
  z.object({
    type: z.literal("set_slab_edge_thickening"),
    slabId: idSchema,
    /** Names the thickening within the slab: setting an id it already has changes that one; a new id adds one. */
    thickeningId: z.string().regex(/^[A-Za-z0-9_.-]{1,40}$/, "a thickening id of letters, digits, _ . - (at most 40)"),
    /** Null removes it. Neither the slab's outline nor its thickness changes. */
    thickening: z
      .object({
        /** The first outline edge it follows (edge i runs from outline point i to the next, as the outline is stored). Left out on a thickening that exists: it keeps its edges. */
        edge: z.number().int().min(0).max(MAX_POINTS).optional(),
        /** Contiguous edges from `edge`; default 1. */
        edgeCount: z.number().int().min(1).max(MAX_POINTS).optional(),
        /** How far it reaches inward from the slab's edge, mm. */
        widthMm: z.number().finite(),
        /** How far it hangs below the slab's underside, mm. */
        depthMm: z.number().finite(),
        profile: z.enum(["rectangular", "tapered"]).optional(),
        /** Tapered only: its width at the bottom, mm. */
        bottomWidthMm: z.number().finite().optional(),
      })
      .strict()
      .nullable(),
  }),
  z.object({
    type: z.literal("set_element_thickness"),
    /** Floors (slabs) and walls. A floor's top stays on its level and its underside moves; what runs to that underside follows. */
    elementIds: z.array(idSchema).min(1).max(MAX_IDS),
    thicknessMm: z.number().positive().max(10_000),
  }),
  z.object({
    type: z.literal("set_opening_size"),
    /** Doors, windows and plain openings, resized in place: id, host, centre, sill, type and values stay. */
    elementIds: z.array(idSchema).min(1).max(MAX_IDS),
    /** New width, mm, about the same centre. Absent: unchanged. */
    widthMm: z.number().positive().max(100_000).optional(),
    /** New height, mm, up from the same sill. Absent: unchanged. */
    heightMm: z.number().positive().max(100_000).optional(),
  }),
  z.object({
    type: z.literal("lock_elements"),
    elementIds: z.array(idSchema).min(1).max(MAX_IDS),
    state: z.enum(KNOWN_LOCK_STATES),
    reason: z.string().trim().min(1).max(300),
  }),
  z.object({
    type: z.literal("unlock_elements"),
    elementIds: z.array(idSchema).min(1).max(MAX_IDS),
  }),
  z.object({
    type: z.literal("create_element_type"),
    /** Chosen by the sender so a retried request makes the same type. */
    typeId: idSchema,
    name: z.string().trim().min(1).max(120),
    classId: z.string().max(REGISTRY_ID_MAX_LENGTH).regex(REGISTRY_ID_PATTERN, "a class id (zz.partition)").optional(),
    /**
     * Kinds it may type (ceilings take types too: an acoustic tile, gypsum board, a rated assembly), and any
     * add-on kind drawn with create_element (a pack's roof kind). Absent: any building or structure kind.
     */
    forKinds: z.array(z.string().min(1).max(REGISTRY_ID_MAX_LENGTH).regex(REGISTRY_ID_PATTERN, "an element kind (wall, ceiling, a pack's zz.kind)")).min(1).max(9).optional(),
    values: z.record(paramKey, paramValue).refine((v) => Object.keys(v).length <= 80, { message: "at most 80 values" }).optional(),
    /** Drawn dimensions for elements of this type, mm (applied when creating or retyping an element). */
    size: z
      .object({
        thicknessMm: z.number().finite().positive().max(10_000).optional(),
        widthMm: z.number().finite().positive().max(20_000).optional(),
        heightMm: z.number().finite().positive().max(50_000).optional(),
        depthMm: z.number().finite().positive().max(20_000).optional(),
      })
      .strict()
      .optional(),
  }),
  z.object({
    type: z.literal("set_element_linked_copy"),
    /** Per element: where it was copied from (a linked model's element at a version), or null to stop keeping it in step. */
    stamps: z
      .array(
        z
          .object({
            elementId: idSchema,
            stamp: z.object({ linkId: idSchema, globalId: z.string().min(1).max(100), version: z.string().min(1).max(300), fingerprint: z.string().min(1).max(64) }).strict().nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_IDS),
  }),
  ...createCommandSchemas,
  ...lineEndCommandSchemas,
  ...anchorCommandSchemas,
]);

export type ElementCommand = z.infer<(typeof elementCommandSchemas)[number]>;

const TYPES: ReadonlySet<string> = new Set(elementCommandSchemas.map(schema => schema.shape.type.value));

export function isElementCommand(command: { readonly type: string }): command is ElementCommand {
  return TYPES.has(command.type);
}

export interface ElementCommandContext {
  /** Who is asking (recorded on a lock). */
  readonly actorId?: string;
}

/** Placement kinds each element kind takes. Openings are hosted: they move by their offset along the wall. */
const PLACEMENT_KINDS: Readonly<Record<ElementCoreKind, readonly GeometricPlacement["kind"][]>> = {
  wall: ["line", "path"],
  beam: ["line", "path"],
  grid: ["line", "path"],
  column: ["point", "line"],
  slab: ["area"],
  room: ["area"],
  component: ["point", "line", "path", "area"],
  opening: [],
};

const OLDER_SERVER = "can't take a class, type, values, placement or lock yet: the model server this model is open on is an older version that doesn't store them. Try again once the server is updated";

function writable(el: CoreElement | ClassifiedElement): void {
  if (!elementCoreWritable()) refuse("invalid_value", `${elementName(el)} ${OLDER_SERVER}`, [el.id]);
}

/** A building or structure element (types, placements and locks are theirs alone). */
function coreTarget(reader: TrackedReader, id: string): CoreElement {
  const el = reader.get(asElementId(id));
  if (!isCoreElement(el)) refuse("wrong_kind", `${id} is a ${el.kind.replace(/_/g, " ")}; types, placements and locks are for walls, slabs, openings, rooms, grids, columns, beams and components`, [el.id]);
  writable(el);
  return el;
}

/** Anything that takes a class: the building kinds, zones, spaces, systems, run segments and parts. */
function classTarget(reader: TrackedReader, id: string): CoreElement | ClassifiedElement {
  const el = reader.get(asElementId(id));
  if (!isCoreElement(el) && !isClassifiedElement(el)) refuse("wrong_kind", `${id} is a ${el.kind.replace(/_/g, " ")}; classes are for building elements, zones, spaces, systems, run segments and parts`, [el.id]);
  writable(el);
  return el;
}

/** Anything that takes element-core values: the building kinds, zones, spaces, systems and run segments. Parts take theirs through their type's parameters. */
function valuesTarget(reader: TrackedReader, id: string): CoreElement | ClassifiedElement {
  return classTarget(reader, id);
}

/**
 * Where a key that isn't a pack parameter (`<pack>.<name>`) is set on a part, named exactly (#1307): an instance
 * parameter of the part's type is set on the part with set_parameters scope "instance"; a type parameter with
 * scope "type" (every part of that type changes); a key the type doesn't define is neither.
 */
function partTypeParameterRefusal(model: ModelState, part: PartInstance, key: string): string {
  const type = model.elements[part.typeId];
  const def = type?.kind === "part_type" ? type.definition : undefined;
  const call = (scope: "instance" | "type") => `set_parameters { id: "${part.id}", scope: "${scope}", values: { ${key}: … } }`;
  if (def?.instanceParams.some((p) => p.name === key)) {
    return `${key} is an instance parameter of ${elementName(part)}'s type: each part keeps its own value. Set it with ${call("instance")}`;
  }
  if (def?.typeParams.some((p) => p.name === key)) {
    return `${key} is a type parameter of ${elementName(part)}: it changes every part of type ${def.typeName}. Set it with ${call("type")}`;
  }
  return `${key} isn't a parameter of ${elementName(part)}'s type${def ? ` (${def.typeName})` : ""}, and isn't a pack parameter (<pack>.<name>); add it to the type, or name the pack parameter`;
}

/**
 * A part's `values` hold its type's instance parameters (set_parameters) and,
 * beside them, pack parameters (`PARAMETER_SET_POINT`) that apply to the
 * part's class: its explicit class, else what the class registry in force
 * recognises it as. Each value is checked against the parameter's
 * definition; written only to peers advertising `parts:pack_values`.
 */
function packPartValueRefusal(model: ModelState, part: PartInstance, key: string, value: ParamValue | null): string | null {
  if (key === KEYNOTE_FIELD) {
    if (value === null) return null;
    if (typeof value !== "string") return "Keynote must be text";
    return value.length <= 24 ? null : "Keynote must be at most 24 characters";
  }
  if (isKernelMaterialValueKey(key)) {
    return validateKernelMaterialValue(key, value);
  }
  if (!PACK_PARAMETER_KEY.test(key)) return partTypeParameterRefusal(model, part, key);
  const registry = withPackParameters(builtinRegistry());
  const classes = part.classId !== undefined ? [part.classId] : registry.listClasses().filter((c) => recognizes(c, part, model.elements)).map((c) => c.id);
  const field = classes.map((c) => registry.field(c, key)).find((f) => f !== undefined);
  if (!field) return `${key} isn't a parameter of ${elementName(part)}'s class${classes.length > 0 ? ` (${classes.join(", ")})` : ""}; give the part a class the parameter's pack applies to, or add the pack that defines it`;
  if (value === null) return null;
  switch (field.valueType) {
    case "quantity":
      return typeof value === "number" && Number.isFinite(value) ? null : `${field.label} is a number${field.unit ? ` in ${field.unit}` : ""}`;
    case "boolean":
      return typeof value === "boolean" ? null : `${field.label} is yes or no`;
    case "choice":
      return typeof value === "string" && (field.choices ?? []).includes(value) ? null : `${field.label} is one of ${(field.choices ?? []).join(", ")}`;
    default: {
      if (typeof value !== "string") return `${field.label} is text`;
      const limit = field.maxLength ?? PARAM_TEXT_DEFAULT_MAX;
      return value.length <= limit ? null : `${field.label} must be at most ${limit} characters`;
    }
  }
}

const OPENING_WIDTH_KEYS = new Set(["width", "widthMm", "width_mm", "opening.width", "opening.width_mm"]);
const OPENING_HEIGHT_KEYS = new Set(["height", "heightMm", "height_mm", "opening.height", "opening.height_mm"]);
const OPENING_OFFSET_KEYS = new Set(["offset", "offsetMm", "offset_mm", "opening.offset", "opening.offset_mm"]);
const WALL_THICKNESS_KEYS = new Set(["thickness", "thicknessMm", "thickness_mm", "wall.thickness"]);
const WALL_HEIGHT_KEYS = new Set(["height", "heightMm", "height_mm", "wall.height"]);
const SLAB_THICKNESS_KEYS = new Set(["thickness", "thicknessMm", "thickness_mm", "slab.thickness"]);

/**
 * Refuse `set_element_values` writes to keys that shadow geometry-owned fields
 * (which would otherwise be stored in `values` and silently ignored), and run
 * any pack-kind `validateValues` guard registered on `kernel.element_kind`.
 */
function geometryValueRefusal(el: BimElement, incoming: Readonly<Record<string, ParamValue | null>>, elements: Readonly<Record<string, BimElement>>): string | null {
  const keys = Object.keys(incoming);
  if (el.kind === "opening") {
    for (const k of keys) {
      if (OPENING_WIDTH_KEYS.has(k)) return `${k} is a geometry field on an opening, not a stored value — set_element_values will not resize it; use set_opening_size with widthMm`;
      if (OPENING_HEIGHT_KEYS.has(k)) return `${k} is a geometry field on an opening, not a stored value — set_element_values will not resize it; use set_opening_size with heightMm`;
      if (OPENING_OFFSET_KEYS.has(k)) return `${k} is a geometry field on an opening, not a stored value — set_element_values will not move it; recreate the opening at the new position`;
    }
    return null;
  }
  if (el.kind === "wall") {
    for (const k of keys) {
      if (WALL_THICKNESS_KEYS.has(k)) return `${k} is a geometry field on a wall — use set_element_thickness instead of set_element_values`;
      if (WALL_HEIGHT_KEYS.has(k)) return `${k} is a geometry field on a wall — use set_element_placement with heightMm instead of set_element_values`;
    }
    return null;
  }
  if (el.kind === "slab") {
    for (const k of keys) {
      if (SLAB_THICKNESS_KEYS.has(k)) return `${k} is a geometry field on a slab — use set_element_thickness instead of set_element_values`;
    }
    return null;
  }
  const openEnd = openEndValueRefusal(el, incoming, elements);
  if (openEnd) return openEnd;
  return kindRowOf(el.kind)?.validateValues?.(el, incoming, elements) ?? null;
}

/** The record as it is about to be written: upgraded (class recognised) and at the current version, so the edit and the upgrade are one change. */
function current<T extends CoreElement | ClassifiedElement>(el: T): T;
function current(el: CoreElement | ClassifiedElement): CoreElement | ClassifiedElement {
  // Classified kinds have no per-record upgrade (a stored recognised class would freeze a part's class against its type's category).
  if (!isCoreElement(el)) return el;
  const upgraded = upgradeToElementCore(el);
  const at = currentSchemaVersion(el.kind);
  const next = isCoreElement(upgraded) ? upgraded : el;
  return next.schemaVersion === at ? next : { ...next, schemaVersion: at };
}

type CoreField = "classId" | "typeId" | "values" | "placement" | "locked" | "classSource" | "provenance" | "sectionOutline" | "sectionHole";

function without<T extends CoreElement | ClassifiedElement>(el: T, key: CoreField): T {
  const out: Record<string, unknown> = { ...el };
  delete out[key];
  return out as T; // the same record less one optional field
}

type PlacementInput = z.infer<typeof geometricPlacementSchema>;

/** What every record keeps when it moves, whatever its add-on returns: a move is not a new element. */
const KEPT_ON_MOVE = ["partition", "provenance", "groupId", "phaseCreated", "phaseDemolished"] as const;

/**
 * An add-on kind's record moved on its own level (Mike's idea bank #254). The command checks the destination: a
 * placement the kind takes, a level that exists and is the record's own. The kind's `create.relocate` moves the saved
 * record and checks it by its own rules against what that record keeps, such as an imported riser count. The record
 * keeps its id, zone, group, phases and source; nothing that refers to it has to change. A kind without `relocate` is
 * refused. Null when `el` is not an add-on kind with a create face.
 */
function relocatedAddOnRecord(reader: TrackedReader, el: BimElement, p: PlacementInput, heightMm: number | undefined): BimElement | null {
  const face = kindRowOf(el.kind)?.create;
  if (!face || isCoreElement(el) || isClassifiedElement(el)) return null;
  const what = el.kind.replace(/^[a-z0-9_]+\./, "").replace(/_/g, " ");
  if (p.kind === "path" || !face.placements.includes(p.kind)) {
    refuse("invalid_value", `A ${what} is placed as ${face.placements.map((k) => (k === "area" ? "an area" : `a ${k}`)).join(" or ")}, not ${p.kind === "area" ? "an area" : `a ${p.kind}`}`, [el.id]);
  }
  // The add-on receives only plan geometry for lines and areas. Never discard a requested alignment or span direction.
  if (p.kind === "line" && (p.lateral !== "center" || p.vertical !== "bottom")) {
    refuse("invalid_value", `To move this ${what}, use lateral "center" and vertical "bottom"`, [el.id]);
  }
  if (p.kind === "area" && (p.vertical !== "bottom" || p.spanDirectionDeg !== undefined)) {
    refuse("invalid_value", `To move this ${what}, use vertical "bottom" and omit the span direction`, [el.id]);
  }
  const offAxis =
    heightMm !== undefined ||
    (p.kind === "line" && (p.startOffsetMm !== 0 || p.endOffsetMm !== 0 || (p.rollDeg ?? 0) !== 0 || (p.topOffsetMm ?? 0) !== 0 || p.topLevelId !== undefined || p.topSurface !== undefined || p.baseSurface !== undefined)) ||
    (p.kind === "point" && (p.offsetMm !== 0 || (p.topOffsetMm ?? 0) !== 0 || p.topLevelId !== undefined)) ||
    (p.kind === "area" && (p.offsetMm !== 0 || p.slope !== undefined));
  if (offAxis) refuse("invalid_value", `A ${what}'s height, offsets and slope are set by the add-on that defines it; give only its level and plan points here`, [el.id]);
  // As `checkPlacement` does for core kinds: an add-on may fall back to the id it was given, so check it is a level first.
  if (reader.find(asElementId(p.levelId))?.kind !== "level") refuse("element_not_found", `A ${what} can't be placed on ${p.levelId}: it isn't a level in this model`, [el.id]);
  const savedLevel: unknown = (el as unknown as { readonly levelId?: unknown }).levelId;
  if (savedLevel !== p.levelId) refuse("invalid_value", `A ${what} moves on its own level (${String(savedLevel)}); to put it on ${p.levelId}, delete it and draw it again there`, [el.id]);
  if (!face.relocate) refuse("invalid_value", `The add-on that defines ${what}s doesn't say how to move one; delete it and draw it again where you want it`, [el.id]);
  // Carry native openings through a translation. For a reshape there is
  // no unambiguous transform: require new rings (or [] to close them).
  let next = p;
  if (p.kind === "area" && p.holes === undefined) {
    const rings = planRings(el);
    if (rings?.holes.length) {
      const first = rings.outline[0], target = p.outline[0];
      if (!first || !target) refuse("invalid_value", "Give the new outline with its holes", [el.id]);
      const dx = target.x - first.x, dy = target.y - first.y;
      if (p.outline.length !== rings.outline.length || p.outline.some((v, i) => {
        const was = rings.outline[i];
        return !was || Math.abs(v.x - was.x - dx) > 1e-6 || Math.abs(v.y - was.y - dy) > 1e-6;
      })) {
        refuse("invalid_value", "Give the holes with the new outline, or [] to close them", [el.id]);
      }
      next = { ...p, holes: rings.holes.map(h => h.map(v => ({ x: v.x + dx, y: v.y + dy }))) };
    }
  }
  const placement = checkedKindPlacement(next, el.id);
  const moved = face.relocate(el, placement, reader.model.elements, (id, span) => reader.trackPlacementRead(asElementId(id), span));
  if ("refused" in moved) refuse("invalid_value", moved.refused, [el.id]);
  if (moved.kind !== el.kind || (moved as unknown as { readonly levelId?: unknown }).levelId !== savedLevel) {
    refuse("invalid_value", `The add-on that defines ${what}s returned a different kind or level for a move; nothing was moved`, [el.id]);
  }
  const saved = el as unknown as Readonly<Record<string, unknown>>;
  const out: Record<string, unknown> = { ...moved, id: el.id, version: el.version, authoredRev: el.authoredRev };
  for (const key of KEPT_ON_MOVE) {
    if (saved[key] === undefined) delete out[key];
    else out[key] = saved[key];
  }
  return out as unknown as BimElement;
}

/** The command's placement with its level ids as element ids. */
function toPlacement(p: PlacementInput): GeometricPlacement {
  const levelId = asElementId(p.levelId);
  switch (p.kind) {
    case "point": {
      const { topLevelId, topOffsetMm, ...rest } = p;
      return {
        ...rest,
        levelId,
        ...(topLevelId !== undefined ? { topLevelId: asElementId(topLevelId), ...(topOffsetMm ? { topOffsetMm } : {}) } : {}),
      };
    }
    case "line": {
      const { topLevelId, topOffsetMm, topSurface, baseSurface, ...rest } = p;
      return {
        ...rest,
        levelId,
        ...(topLevelId !== undefined ? { topLevelId: asElementId(topLevelId), ...(topOffsetMm ? { topOffsetMm } : {}) } : {}),
        ...(topSurface ? { topSurface: toBinding(topSurface) } : {}),
        ...(baseSurface ? { baseSurface: toBinding(baseSurface) } : {}),
      };
    }
    case "path":
      return { ...p, levelId };
    case "area":
      return { ...p, levelId };
  }
}

/**
 * Why `classId` can't be set on `el`, or null when it can: it must be a class
 * of the registry in force (the kernel's plus the model's packs'), not a
 * grouping class, and one whose recognition admits the element's kind when it
 * names kinds. Firm classes (`firm:`) live in the host's library, not the pack
 * set, so they pass on shape.
 */
/** Namespaces only the kernel's own classes use: no pack adds to them. */
const KERNEL_CLASS_NAMESPACES: ReadonlySet<string> = new Set(["arch", "mep", "gen", "doc"]);

function classRefusal(classId: string, el: CoreElement | ClassifiedElement): string | null {
  if (classId.startsWith("firm:")) return null;
  const cls = activeClassRegistry().getClass(classId);
  if (!cls) {
    const ns = classId.includes(".") ? (classId.split(".")[0] ?? "") : null;
    if (ns === null) return `"${classId}" isn't a class: a class id has a namespace (arch.wall, zz.partition)`;
    if (KERNEL_CLASS_NAMESPACES.has(ns)) return `"${classId}" isn't one of the model's ${ns} classes`;
    return `"${classId}" isn't a class this model knows: add the pack that defines ${ns} classes to the model, or choose a class it has`;
  }
  if (cls.abstract) return `${cls.label} is a grouping of classes, not one to give an element; choose one of its classes`;
  const kinds = cls.recognize?.elementKinds ?? [];
  if (el.kind === "element_type") {
    // A type's class is its instances' class: it must admit the kinds the type is for.
    const admitted: ReadonlySet<string> = new Set(kinds);
    const outside = kinds.length > 0 ? (el.forKinds ?? []).filter((k) => !admitted.has(k)) : [];
    return outside.length > 0 ? `${cls.label} is a class of ${kinds.map((k) => `${k.replace(/_/g, " ")}s`).join(" and ")}; ${elementName(el)} is for ${outside.map((k) => `${k}s`).join(" and ")}` : null;
  }
  const forParts = el.kind === "part" && (cls.recognize?.partCategories?.length ?? 0) > 0;
  if (kinds.length > 0 && !kinds.includes(el.kind) && !forParts) return `${cls.label} is a class of ${kinds.map((k) => `${k.replace(/_/g, " ")}s`).join(" and ")}; ${elementName(el)} is a ${el.kind.replace(/_/g, " ")}`;
  return null;
}

const sameVec = (a: Vec2, b: Vec2): boolean => a.x === b.x && a.y === b.y;

/** A dimension as stored: to 0.1 mm. */
const roundDim = (mm: number): number => Math.round(mm * 10) / 10;

type Member = Extract<CoreElement, { kind: "column" | "beam" }>;

const sameDesignation = (a: string, b: string): boolean => a.trim().toUpperCase() === b.trim().toUpperCase();

/**
 * A column or beam redrawn from each section parameter this edit sets
 * (`kernel.section_parameter`): a column's plan size, a beam's width and depth,
 * and a beam's section name where it shows the section, so the stored value and
 * the drawn member agree. Everything else (id, placement, mark, phase, stage,
 * type) stays. The row's words refuse a section the member can't take; a cleared
 * value leaves the member drawn as it is. Editing only a detail of the section
 * (its stated dimensions) redraws the member from the section it already names.
 */
function drawnFromSection(el: Member, base: Member, incoming: Readonly<Record<string, ParamValue | null>>, reader: TrackedReader): Member {
  let out = el;
  for (const [key, given] of Object.entries(incoming)) {
    if (!PACK_PARAMETER_KEY.test(key)) continue;
    const named = sectionParameterFor(key);
    const row = named ?? sectionParameterDetailedBy(key);
    if (!row || (!named && incoming[row.key] !== undefined)) continue;
    const type = out.typeId !== undefined ? reader.find(out.typeId) : undefined;
    const inherited = type?.kind === "element_type" ? type.values : undefined;
    const value = named ? given : out.values?.[row.key] ?? inherited?.[row.key];
    if (value === undefined) continue;
    const before = base.values?.[row.key];
    const shown = out.kind === "beam" && ((typeof before === "string" && sameDesignation(out.sectionName, before)) || out.sectionName === "Beam" || (before === undefined && out.typeId === undefined));
    if (value === null) {
      if (out.kind === "beam" && typeof before === "string" && sameDesignation(out.sectionName, before)) {
        out = { ...out, sectionName: type?.kind === "element_type" ? type.name : "Beam" };
      }
      continue;
    }
    const mark = base.values?.["mark"];
    const details = Object.fromEntries((row.detailKeys ?? []).flatMap((k) => (inherited?.[k] === undefined ? [] : [[k, inherited[k]]])));
    const drawn = row.resolve({ kind: out.kind, classId: out.classId, value, values: { ...details, ...out.values }, name: typeof mark === "string" && mark.trim() ? `${elementName(base)} (${mark.trim()})` : elementName(base) });
    if (typeof drawn === "string") refuse("invalid_value", drawn, [base.id]);
    const widthMm = roundDim(drawn.widthMm);
    const depthMm = roundDim(drawn.depthMm);
    if (!(widthMm > 0 && depthMm > 0)) refuse("invalid_value", `${drawn.name} has no width and depth to draw ${elementName(base)} with`, [base.id]);
    // A pack can resize a member without contributing a catalogue of physical profiles.
    // The new section replaces the old outline even if both have the same bounding box.
    out = withoutSectionOutline(out);
    // A name taken from the type stays on the type.
    const values = named || out.values?.[row.key] !== undefined ? { ...out.values, [row.key]: drawn.name } : out.values;
    out = { ...out, ...(values ? { values } : {}) };
    out = out.kind === "column" ? { ...out, size: { x: widthMm, y: depthMm } } : { ...out, widthMm, depthMm, ...(shown ? { sectionName: drawn.name } : {}) };
  }
  return out;
}

/** A wall at a new thickness, rounded to 0.1 mm. A wall placed by a face keeps that face where it is; its centreline moves with the new thickness. */
function withWallThickness(wall: Extract<CoreElement, { kind: "wall" }>, thicknessMm: number): CoreElement {
  const thick = { ...wall, thickness: roundDim(thicknessMm) };
  return thick.placement ? placed(thick, thick.placement) : thick;
}

/** Check that a resized opening still fits inside its host wall and doesn't overlap another opening in the same wall. */
function checkResizedOpening(opening: Opening, nextWidth: number, nextHeight: number, working: Readonly<Record<string, BimElement>>, model: ModelState): void {
  const host = working[opening.hostId];
  const line = host ? hostLineOf(host, working) : null;
  if (!host || !line) return;
  const units = unitSystemOf(model);
  const what = opening.openingType.replace(/_/g, " ");
  const len = Math.hypot(line.end.x - line.start.x, line.end.y - line.start.y);
  if (opening.offset - nextWidth / 2 < 0 || opening.offset + nextWidth / 2 > len) {
    refuse("invalid_value", `The ${what} would be ${lengthText(nextWidth, units)} wide and wouldn't fit on its wall (${lengthText(len, units)} long). Move it along the wall or pick a narrower type`, [opening.id, host.id]);
  }
  const { sillMm: newLo, problem } = openingWallFit(opening, working, {
    what, heightMm: nextHeight, hostName: `wall ${host.id}`, hostHeightMm: host.kind === "wall" ? host.height : null, units,
  });
  if (host.kind === "wall" && problem) refuse("invalid_value", problem, [opening.id, host.id]);
  checkOpeningHole(opening, working, model, { width: nextWidth, height: nextHeight, sillMm: newLo });
}

/**
 * Check the hole an opening cuts at this size: inside its wall, and clear of every other opening's hole in it. The
 * hole is the opening's own size unless its values give it a reach past the opening (`OPENING_CUT_KEYS`). With
 * `onlyReach`, for an edit that didn't check its neighbours before, a pair where neither hole reaches past its
 * opening is left alone, so such edits are as before for every opening without a reach.
 * An in-place resize checks the final batch against the original wall and its original openings.
 */
function checkOpeningHole(opening: Opening, working: Readonly<Record<string, BimElement>>, model: ModelState, size: { readonly width?: number; readonly height?: number; readonly sillMm?: number } = {}, options: { readonly onlyReach?: boolean; readonly resize?: TrackedReader } = {}): void {
  const { onlyReach, resize } = options;
  const host = working[opening.hostId];
  const line = host ? hostLineOf(host, working) : null;
  if (!host || !line) return;
  const units = unitSystemOf(model);
  const what = opening.openingType.replace(/_/g, " ");
  const len = Math.hypot(line.end.x - line.start.x, line.end.y - line.start.y);
  const hole = openingHoleSpan(opening, working, size);
  const own = hasOpeningCut(opening, working);
  if (own) {
    const why = openingHoleProblem(what, hole, len, units);
    if (why) refuse("invalid_value", why, [opening.id, host.id]);
  }
  if (resize && host.kind === "wall") {
    const cut = OPENING_VOID_ROW.voidOf(opening, host, working);
    if (cut && voidAboveWallTop(host, cut))
      refuse("invalid_value", `The hole around the ${what} would reach above the top of ${elementName(host)}; shorten the opening or reduce the gap above it`, [opening.id, host.id]);
  }
  // Resizing cannot rehost an opening. Use the existing wall index, but read sizes from the completed draft.
  for (const siblingId of hostedIds(resize ? model.elements : working, host.id)) {
    if (siblingId === opening.id) continue;
    const other = working[siblingId];
    if (other?.kind !== "opening") continue;
    // `onlyReach`: an edit that never checked neighbours before checks them only where a hole reaches past its opening.
    if (onlyReach && !own && !hasOpeningCut(other, working)) continue;
    if (resize) {
      resize.find(other.id);
      if (other.typeId) resize.find(other.typeId);
    }
    const o = openingHoleSpan(other, working);
    const horizOverlap = hole.a < o.b && o.a < hole.b;
    const vertOverlap = hole.lo < o.hi && o.lo < hole.hi;
    if (horizOverlap && vertOverlap) {
      if (resize && !own && !hasOpeningCut(other, working)) {
        // A pre-existing overlap between ordinary openings remains a model check.
        const was = model.elements[opening.id];
        const otherWas = model.elements[other.id];
        if (was?.kind === "opening" && otherWas?.kind === "opening") {
          const a = openingHoleSpan(was, model.elements);
          const b = openingHoleSpan(otherWas, model.elements);
          if (a.a < b.b && b.a < a.b && a.lo < b.hi && b.lo < a.hi) continue;
        }
        refuse("invalid_value", `At ${lengthText(opening.width, units)} wide the ${what}${opening.mark ? ` ${opening.mark}` : ""} would overlap the ${other.openingType.replace(/_/g, " ")}${other.mark ? ` ${other.mark}` : ""} beside it; move one along the wall first or make it narrower`, [opening.id, other.id]);
      }
      refuse("invalid_value", `The ${what} would overlap ${other.mark ? `${other.openingType.replace(/_/g, " ")} ${other.mark}` : `the ${other.openingType.replace(/_/g, " ")} next to it`} in this wall; move one of them or pick a narrower type`, [opening.id, other.id]);
    }
  }
}

/** A beam or column without its own section outline (and so without its void); anything else as it is. */
function withoutSectionOutline<T extends CoreElement>(el: T): T {
  if (el.kind !== "beam" && el.kind !== "column") return el;
  const plain = el.sectionOutline !== undefined ? without(el, "sectionOutline") : el;
  return (plain as Extract<CoreElement, { kind: "beam" | "column" }>).sectionHole !== undefined ? without(plain, "sectionHole") : plain;
}

/** Catalogue choices affect plain as well as classified members, even on a type. */
function memberSectionFields(el: BimElement): readonly string[] {
  if (el.kind !== "beam" && el.kind !== "column") return [];
  return memberCatalogues().filter((c) => c.kind === el.kind).map((c) => c.field);
}

/** Whether an edit of a type's values changes the section this member takes: a name it inherits is set, or a detail of it is set or cleared. */
function typeEditResections(member: Member, edit: Readonly<Record<string, ParamValue | null>>): boolean {
  const inherits = (key: string): boolean => member.values?.[key] === undefined;
  return memberCatalogues().some((c) => c.kind === member.kind
    && ((inherits(c.field) && typeof edit[c.field] === "string") || (c.detailFields ?? []).some((key) => inherits(key) && edit[key] !== undefined)));
}

/** A selected profile replaces the previous outline and its stored box together.
 * Keep an unsized, type-only beam dependent on its type rather than making it an override. */
function applyCatalogueBox(el: Extract<CoreElement, { kind: "beam" | "column" }>, elements: ModelState["elements"]) {
  const member = withoutSectionOutline(el);
  const profile = catalogueSectionOf(member, elements);
  if (!profile) return member;
  const box = sectionOutlineBox(profile.outline);
  const widthMm = roundDim(box.width);
  const depthMm = roundDim(box.depth);
  if (member.kind === "column") {
    return member.size.x === widthMm && member.size.y === depthMm ? member : { ...member, size: { x: widthMm, y: depthMm } };
  }
  return member.widthMm === widthMm && member.depthMm === depthMm ? member : { ...member, widthMm, depthMm };
}

/** Apply a new ElementType (its name and stated drawn size, when changing type) to any typed core element. */
function applyElementType(
  base: CoreElement,
  typeId: ElementId,
  newType: ElementTypeElement | null,
  size: ElementTypeSize | undefined,
  working: Readonly<Record<string, BimElement>>,
  model: ModelState,
): { readonly next: CoreElement; readonly resized: boolean; readonly wallThicknessMm?: number } {
  const typed = { ...base, typeId };
  const label = newType ? newType.name : null;
  const sameType = base.typeId === typeId;
  switch (typed.kind) {
    case "wall": {
      const named = label === null ? typed : { ...typed, wallType: label };
      if (size?.thicknessMm === undefined || sameType) return { next: named, resized: false };
      const t = roundDim(size.thicknessMm);
      return { next: withWallThickness(named, t), resized: t !== typed.thickness, wallThicknessMm: t };
    }
    case "slab": {
      if (size?.thicknessMm === undefined || sameType) return { next: typed, resized: false };
      const t = roundDim(size.thicknessMm);
      return { next: { ...typed, thickness: t }, resized: t !== typed.thickness };
    }
    case "beam": {
      // A new type is a new section: the member's own outline goes with the old one (undo brings it back).
      const named = sameType ? typed : { ...withoutSectionOutline(typed), ...(label === null ? {} : { sectionName: label }) };
      if (sameType || (size?.widthMm === undefined && size?.depthMm === undefined)) return { next: named, resized: false };
      const widthMm = size.widthMm !== undefined ? roundDim(size.widthMm) : named.widthMm;
      const depthMm = size.depthMm !== undefined ? roundDim(size.depthMm) : named.depthMm;
      const resized = widthMm !== named.widthMm || depthMm !== named.depthMm;
      return {
        next: {
          ...named,
          ...(widthMm !== undefined ? { widthMm } : {}),
          ...(depthMm !== undefined ? { depthMm } : {}),
        },
        resized,
      };
    }
    case "component": {
      const named = label === null ? typed : { ...typed, typeName: label };
      // A type's height applies to furniture and casework, which keep their own.
      const typeHeightMm = keepsOwnHeight(named.category) ? size?.heightMm : undefined;
      if (!size || sameType || (size.widthMm === undefined && size.depthMm === undefined && typeHeightMm === undefined)) return { next: named, resized: false };
      const x = size.widthMm !== undefined ? roundDim(size.widthMm) : named.size.x;
      const y = size.depthMm !== undefined ? roundDim(size.depthMm) : size.widthMm !== undefined ? roundDim(size.widthMm) : named.size.y;
      const sized = { ...named, size: { x, y } };
      const next = typeHeightMm !== undefined ? withComponentHeight(base.kind === "component" ? base : sized, sized, typeHeightMm, model) : sized;
      return { next, resized: x !== named.size.x || y !== named.size.y || next.height !== named.height };
    }
    case "column": {
      if (sameType) return { next: typed, resized: false };
      const own = withoutSectionOutline(typed);
      if (size?.widthMm === undefined && size?.depthMm === undefined && size?.heightMm === undefined) return { next: own, resized: false };
      const x = size.widthMm !== undefined ? roundDim(size.widthMm) : typed.size.x;
      const y = size.depthMm !== undefined ? roundDim(size.depthMm) : size.widthMm !== undefined ? roundDim(size.widthMm) : typed.size.y;
      const tiedTop = typed.placement?.kind === "point" && typed.placement.topLevelId !== undefined;
      const height = !tiedTop && size.heightMm !== undefined ? roundDim(size.heightMm) : typed.height;
      const resized = x !== typed.size.x || y !== typed.size.y || height !== typed.height;
      return { next: { ...own, size: { x, y }, ...(height !== undefined ? { height } : {}) }, resized };
    }
    case "opening": {
      if (sameType) return { next: typed, resized: false };
      const nextWidth = size?.widthMm !== undefined ? roundDim(size.widthMm) : typed.width;
      const nextHeight = size?.heightMm !== undefined ? roundDim(size.heightMm) : typed.height;
      const resized = nextWidth !== typed.width || nextHeight !== typed.height;
      if (resized || (base.kind === "opening" && openingSillMm(typed, working) !== openingSillMm(base, working))) {
        checkResizedOpening(typed, nextWidth, nextHeight, working, model);
        return { next: { ...typed, width: nextWidth, height: nextHeight }, resized };
      }
      return { next: typed, resized: false };
    }
    default:
      return { next: typed, resized: false };
  }
}

/** Restore default type-derived label when an element's type is cleared with `typeId: null`. */
function clearElementType(base: CoreElement): CoreElement {
  const cleared = without(base, "typeId");
  if (base.typeId === undefined) return cleared;
  if (cleared.kind === "wall") return { ...cleared, wallType: "Wall" };
  if (cleared.kind === "beam") return { ...cleared, sectionName: "Beam" };
  if (cleared.kind === "component") return { ...cleared, typeName: "Component" };
  return cleared;
}

/** The element with `placement` written and its flat fields mirrored, so a reader that knows only the flat fields sees the same geometry. */
function placed(el: CoreElement, p: GeometricPlacement): CoreElement {
  const r = (v: Vec2): Vec2 => roundVec(v);
  switch (el.kind) {
    case "wall":
    case "beam":
    case "grid": {
      if (p.kind === "line") {
        // A wall's flat start and end are its centreline; beams and grids keep the placement line.
        const c = el.kind === "wall" ? lineCentreline(p, el.thickness) : null;
        const start = c ? { x: c.start.x, y: c.start.y } : p.start;
        const end = c ? { x: c.end.x, y: c.end.y } : p.end;
        return { ...el, placement: p, start: r(start), end: r(end) };
      }
      if (p.kind === "path") return { ...el, placement: p, start: r(p.start), end: r(pathEnd(p)) };
      return el;
    }
    case "column":
      return { ...el, placement: p, position: r(p.kind === "point" ? p.position : p.kind === "line" ? p.start : el.position) };
    case "slab": {
      if (p.kind !== "area") return el;
      const outline = p.outline.map(r);
      // Turned-down edges follow the outline: the end points they are bound to move with it (placement/slab-edge-thickening.ts).
      return { ...el, placement: p, outline, ...(el.edgeThickenings?.length ? { edgeThickenings: rebindEdgeThickenings(el.outline, outline, el.edgeThickenings) } : {}) };
    }
    case "room": {
      if (p.kind !== "area") return el;
      const area = areaOf(p).planAreaMm2;
      return { ...el, placement: p, outline: p.outline.map(r), areaSqM: Math.round((area / 1e6) * 100) / 100 };
    }
    case "component": {
      if (p.kind === "point") return { ...el, placement: p, position: r(p.position), rotationDeg: p.rotationDeg };
      if (p.kind === "line") return { ...el, placement: p, position: r({ x: (p.start.x + p.end.x) / 2, y: (p.start.y + p.end.y) / 2 }), rotationDeg: (Math.atan2(p.end.y - p.start.y, p.end.x - p.start.x) * 180) / Math.PI };
      if (p.kind === "path") return { ...el, placement: p, position: r(p.start) };
      const centroid = areaOf(p).centroid;
      return { ...el, placement: p, position: r(centroid ?? el.position) };
    }
    case "opening":
      return el;
  }
}

function checkPlacement(reader: TrackedReader, el: CoreElement, p: GeometricPlacement): void {
  const allowed = PLACEMENT_KINDS[el.kind];
  const name = coreElementName(el);
  if (allowed.length === 0) refuse("unsupported_geometry", `${name} sits in its wall; move it along the wall instead of placing it`, [el.id]);
  if (!allowed.includes(p.kind)) refuse("unsupported_geometry", `${name} can't be placed as ${p.kind === "area" ? "an area" : `a ${p.kind}`}; it takes ${allowed.map((k) => (k === "area" ? "an area" : `a ${k}`)).join(" or ")}`, [el.id]);
  const level = reader.find(asElementId(p.levelId));
  if (level?.kind !== "level") refuse("element_not_found", `${name} can't be placed on ${p.levelId}: it isn't a level in this model`, [el.id]);
  if ((p.kind === "line" || p.kind === "point") && p.topLevelId !== undefined && reader.find(asElementId(p.topLevelId))?.kind !== "level") refuse("element_not_found", `${name}'s top level ${p.topLevelId} isn't a level in this model`, [el.id]);
  if (p.kind === "line") checkSurfaceBindings(reader, el.kind, name, el.id, p);
  if (p.kind === "line" && sameVec(p.start, p.end)) refuse("invalid_value", `${name} would start and end at the same point`, [el.id]);
  if (p.kind === "path" && p.profile) {
    for (let i = 1; i < p.profile.length; i++) {
      const a = p.profile[i - 1];
      const b = p.profile[i];
      if (a && b && b.stationMm <= a.stationMm) refuse("invalid_value", `${name}'s profile stations must go up along the path (${lengthText(b.stationMm, unitSystemOf(reader.model))} comes after ${lengthText(a.stationMm, unitSystemOf(reader.model))})`, [el.id]);
    }
  }
  if (p.kind === "area" && areaOf(p).planAreaMm2 <= 0) refuse("invalid_value", `${name}'s outline, less its holes, has no area`, [el.id]);
  if (p.kind === "area") {
    const holeProblem = areaHolesProblem(p.outline, p.holes);
    if (holeProblem) refuse("invalid_value", `${name}'s ${holeProblem}`, [el.id]);
  }
}

function levelName(reader: TrackedReader, id: ElementId): string {
  const l = reader.find(id);
  return l?.kind === "level" ? l.name : id;
}

/**
 * A furniture or casework piece given its own height. Refused when the height
 * rounds to 0, which a reader would take as no height. A piece getting its first
 * height keeps the base it was drawn at: one with no height was always drawn from
 * its floor, whatever offset it stored (older imports stored the placement origin),
 * so that offset goes to 0. An edit that gives a different offset sets the base.
 */
function withComponentHeight(before: Component, next: Component, heightMm: number, model: ModelState): Component {
  const height = roundedComponentHeightMm(heightMm);
  if (height === null) refuse("invalid_value", componentHeightRefusal(coreElementName(next), heightMm, unitSystemOf(model)), [next.id]);
  const was = before.placement;
  const p = next.placement;
  if (storedComponentHeightMm(before) !== null || was?.kind !== "point" || p?.kind !== "point" || p.offsetMm !== was.offsetMm || p.offsetMm === 0) return { ...next, height };
  return { ...next, height, placement: { ...p, offsetMm: 0 } };
}

/**
 * The placed element's body height: a tied top writes it from the two
 * levels (refused when the top isn't above the base); otherwise `heightMm`,
 * when given, is its own height.
 */
function withTopOrHeight(reader: TrackedReader, el: CoreElement, heightMm: number | undefined, before: CoreElement = el): CoreElement {
  const p = topTieOf(el);
  const row = topTieRow(el.kind);
  const name = coreElementName(el);
  const line = el.placement?.kind === "line" ? el.placement : null;
  if (line?.topSurface) {
    if (heightMm !== undefined) refuse("invalid_value", `${name}'s top follows ${surfaceBindingWords(line.topSurface)}; leave the height out, or give it a set height to type one`, [el.id]);
    // Its height is worked out from the surface when the edit finishes (`placement/surface-follow.ts`).
    return el;
  }
  if (p && p.topLevelId !== undefined) {
    if (!row) refuse("invalid_value", `${name} can't be tied to a level: its kind keeps no height to follow one`, [el.id]);
    if (heightMm !== undefined) refuse("invalid_value", `${name}'s top follows ${levelName(reader, p.topLevelId)}; leave the height out, or untie its top to type one`, [el.id]);
    const elevation = (id: ElementId) => {
      const l = reader.find(id);
      return l?.kind === "level" ? l.elevationMm : null;
    };
    const tied = withTiedHeight(el, elevation);
    if (tied === null && tiedHeightMm(p, elevation) === null) refuse("invalid_value", `${levelName(reader, p.topLevelId)} isn't above ${levelName(reader, p.levelId)}, so ${name} would have no height; pick a level above it`, [el.id]);
    const next = tied && isCoreElement(tied) ? tied : el;
    // A peer that doesn't store ties (`walls:top_constraint`) is sent the height it works out to.
    if (peerReads(WALLS_TOP_CONSTRAINT_FEATURE) || (next.placement?.kind !== "line" && next.placement?.kind !== "point")) return next;
    const { topLevelId: _top, topOffsetMm: _offset, ...untied } = next.placement;
    return { ...next, placement: untied };
  }
  if (heightMm === undefined) return el;
  if (el.kind === "component") {
    if (!keepsOwnHeight(el.category)) refuse("invalid_value", `${name} keeps no height of its own; only furniture and casework do`, [el.id]);
    return withComponentHeight(before.kind === "component" ? before : el, el, heightMm, reader.model);
  }
  if (!row) refuse("invalid_value", `${name} takes no height`, [el.id]);
  const next = row.withHeight(el, Math.round(heightMm));
  return isCoreElement(next) ? next : el;
}

function withoutProfile(el: Extract<CoreElement, { kind: "wall" }>): CoreElement {
  const { bodyProfile: _profile, ...rest } = el;
  return rest;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

const TYPEABLE_CORE_KINDS: ReadonlySet<string> = new Set([...ELEMENT_CORE_KINDS, "ceiling"]);

/** A new shared type for building and structure elements, gated on `elements:types`. */
function createElementType(reader: TrackedReader, working: Record<string, BimElement>, command: Extract<ElementCommand, { type: "create_element_type" }>): ExecuteResult {
  const id = asElementId(command.typeId);
  if (reader.find(id)) refuse("already_exists", `${command.typeId} already exists; choose a new id`, [id]);
  if (!peerReads(ELEMENT_TYPES_FEATURE)) refuse("invalid_value", `The type ${command.name} can't be saved yet: the model server this model is open on is an older version that doesn't store element types. Try again once the server is updated`);
  const untypeable = (command.forKinds ?? []).filter((k) => !TYPEABLE_CORE_KINDS.has(k) && !kindRowOf(k)?.create);
  if (untypeable.length > 0) refuse("invalid_value", `${command.name} can't be a type for ${untypeable.join(" or ")}: a type is for walls, slabs, openings, rooms, grids, columns, beams, components, ceilings, or an add-on kind drawn with create_element (a pack's zz.kind)`);
  const type: ElementTypeElement = {
    id,
    version: 0,
    authoredRev: {},
    partition: GLOBAL_PARTITION,
    kind: "element_type",
    name: command.name,
    ...(command.forKinds ? { forKinds: command.forKinds } : {}),
    ...(command.values ? { values: command.values } : {}),
    ...(command.size && Object.keys(command.size).length > 0 ? { size: command.size } : {}),
  };
  if (command.classId !== undefined) {
    const why = classRefusal(command.classId, type);
    if (why) refuse("invalid_value", why);
  }
  working[id] = command.classId !== undefined ? { ...type, classId: command.classId } : type;
  return finish(reader, working, [id], [], () => [], { summary: [`Made the type ${command.name}`] });
}

export function executeElementCommand(model: ModelState, command: ElementCommand, context: ElementCommandContext = {}): ExecuteResult {
  return guard(() => {
    const reader = new TrackedReader(model);
    const working = draftElements(model.elements);
    const touched: ElementId[] = [];
    const write = (el: CoreElement | ClassifiedElement, next: CoreElement | ClassifiedElement): void => {
      working[el.id] = next;
      touched.push(el.id);
    };
    if (command.type === "create_element_type") return createElementType(reader, working, command);
    if (isCreateCommand(command)) return executeCreateCommand(reader, working, command);
    if (isLineEndCommand(command)) return executeLineEndCommand(reader, working, command);
    if (isAnchorCommand(command)) return executeAnchorCommand(reader, working, command);
    if (command.type === "set_wall_end_attachment") {
      const wall = requireKind(reader.get(asElementId(command.wallId)), "wall");
      writable(wall);
      if (!peerReads(WALLS_END_ATTACHMENT_FEATURE)) refuse("invalid_value", "This model server does not support wall-end attachments yet.", [wall.id]);
      const { endAttachments: saved, ...base } = current(wall);
      const attachments = { ...saved };
      if (command.target) {
        const target = requireKind(reader.get(asElementId(command.target.wallId)), "wall");
        if (wall.id === target.id) refuse("invalid_value", "Choose another wall as the end attachment.", [wall.id]);
        if (wall.placement?.kind === "path" || target.placement?.kind === "path") refuse("unsupported_geometry", "End attachments currently support straight walls only.", [wall.id, target.id]);
        attachments[command.end] = { wallId: target.id, part: command.target.part };
      } else {
        delete attachments[command.end];
      }
      write(wall, Object.keys(attachments).length ? { ...base, endAttachments: attachments } : base);
      const summary = command.target
        ? `Set the intended ${command.end} join of wall ${wall.id} to the ${command.target.part} of wall ${command.target.wallId}`
        : `Cleared the intended ${command.end} join of wall ${wall.id}`;
      const edit = { elementId: wall.id, field: `endAttachments.${command.end}`, value: canonicalJson(attachments[command.end] ?? null) };
      return finish(reader, working, touched, [edit], () => [{ kind: "field_equals", ...edit }], { summary: [summary] });
    }
    if (command.type === "set_slab_edge_thickening") {
      const slab = requireKind(reader.get(asElementId(command.slabId)), "slab");
      writable(slab);
      if (!peerReads(SLABS_EDGE_THICKENING_FEATURE)) refuse("invalid_value", "This model server does not support turned-down slab edges yet.", [slab.id]);
      const base = current(slab);
      const units = unitSystemOf(model);
      const list = [...(base.edgeThickenings ?? [])];
      const at = list.findIndex((t) => t.id === command.thickeningId);
      const name = coreElementName(slab);
      let next: SlabEdgeThickening | null = null;
      if (command.thickening === null) {
        if (at < 0) refuse("invalid_value", `${name} has no edge thickening ${command.thickeningId} to remove`, [slab.id]);
        list.splice(at, 1);
      } else {
        const spec = command.thickening;
        const profile = spec.profile ?? "rectangular";
        const dims = { widthMm: roundDim(spec.widthMm), depthMm: roundDim(spec.depthMm), profile, ...(spec.bottomWidthMm !== undefined ? { bottomWidthMm: roundDim(spec.bottomWidthMm) } : {}) } as const;
        const problem = edgeThickeningDimensionProblem(dims, units);
        if (problem) refuse("invalid_value", `${name}'s edge thickening ${command.thickeningId}: ${problem}`, [slab.id]);
        let run = at >= 0 ? list[at]!.run : null;
        if (spec.edge !== undefined) {
          const bound = runFromStoredEdges(base.outline, spec.edge, spec.edgeCount ?? 1);
          if (typeof bound === "string") refuse("invalid_value", `${name}'s edge thickening ${command.thickeningId}: ${bound}`, [slab.id]);
          run = bound;
        }
        if (!run) refuse("invalid_value", `${name}'s edge thickening ${command.thickeningId} is new: say which edge it follows with edge`, [slab.id]);
        next = { id: command.thickeningId, run, ...dims };
        if (at >= 0) list[at] = next;
        else if (list.length >= EDGE_THICKENINGS_MAX) refuse("invalid_value", `${name} already has ${EDGE_THICKENINGS_MAX} edge thickenings`, [slab.id]);
        else list.push(next);
        // It must fit: dormant at once means its edge is gone, it is too wide, or it overlaps another band.
        const after = readSlabEdgeThickenings({ ...base, edgeThickenings: list }, units);
        const bad = after.dormant.find((d) => d.thickening.id === next!.id);
        if (bad) refuse("invalid_value", `${name}'s edge thickening ${next.id} can't be drawn: ${bad.reason}`, [slab.id]);
      }
      // Whatever worked before still must: an edit may not quietly switch another thickening off.
      const was = readSlabEdgeThickenings(base, units).resolved;
      const now = readSlabEdgeThickenings({ ...base, edgeThickenings: list }, units);
      const lost = was.find((r) => now.dormant.some((d) => d.thickening.id === r.thickening.id));
      if (lost) refuse("invalid_value", `${name}'s edge thickening ${lost.thickening.id} would stop fitting after this change: ${now.dormant.find((d) => d.thickening.id === lost.thickening.id)!.reason}`, [slab.id]);
      const out: Record<string, unknown> = { ...base };
      if (list.length > 0) out.edgeThickenings = list;
      else delete out.edgeThickenings;
      write(slab, out as unknown as typeof base);
      const summary = next
        ? `${at >= 0 ? "Changed" : "Added"} the ${next.profile} edge thickening ${next.id} on ${name}: ${fineLengthText(next.widthMm, unitSystemOf(model))} wide, ${fineLengthText(next.depthMm, unitSystemOf(model))} below its underside`
        : `Removed the edge thickening ${command.thickeningId} from ${name}`;
      const edit = { elementId: slab.id, field: `edgeThickenings.${command.thickeningId}`, value: canonicalJson(next) };
      return finish(reader, working, touched, [edit], () => [{ kind: "field_equals", ...edit }], { summary: [summary] });
    }
    if (command.type === "set_element_linked_copy") {
      if (!peerReads(ELEMENTS_LINKED_COPY_FEATURE)) refuse("invalid_value", "Copies of the linked model's elements can't be kept in step yet: the model server this model is open on is an older version. Try again once it is updated");
      for (const { elementId, stamp } of command.stamps) {
        const el = coreTarget(reader, elementId);
        const base = current(el);
        const { linkedCopy: _drop, ...rest } = base.provenance ?? {};
        const provenance = stamp ? { ...rest, ifcGlobalId: stamp.globalId, linkedCopy: stamp } : rest;
        write(el, Object.keys(provenance).length === 0 ? without(base, "provenance") : { ...base, provenance });
      }
      const n = command.stamps.length;
      const cleared = command.stamps.every((s) => s.stamp === null);
      return finish(reader, working, touched, [], () => [], { summary: [cleared ? `Stopped keeping ${plural(n, "element")} in step with the linked model` : `Kept ${plural(n, "element")} in step with the linked model`] });
    }
    const ids = command.type === "set_element_placement" ? [command.elementId] : [...new Set(command.elementIds)];
    const core = (): CoreElement[] => ids.map((id) => coreTarget(reader, id));
    let summary: string;
    switch (command.type) {
      case "set_element_class": {
        const targets = ids.map((id) => classTarget(reader, id));
        for (const el of targets) {
          const why = command.classId === null ? null : classRefusal(command.classId, el);
          if (why) refuse("invalid_value", why, [el.id]);
          const base = current(el);
          // An explicit class (or clearing one) is the person's: recognition never refreshes it.
          const plain = without(base, "classSource");
          write(el, command.classId === null ? without(plain, "classId") : { ...plain, classId: command.classId });
        }
        summary = command.classId === null ? `Cleared the class of ${plural(targets.length, "element")}` : `Set ${plural(targets.length, "element")} to class ${command.classId}`;
        break;
      }
      case "set_element_type": {
        const targets = core();
        let adopted: string | null = null;
        if (command.typeId !== null) {
          const existing = reader.find(asElementId(command.typeId));
          const starter = existing ? null : starterElementType(command.typeId);
          let found = existing;
          if (starter) {
            const wrongVariant = starter.variant === undefined ? undefined : targets.find((t) => t.kind === "opening" && t.openingType !== starter.variant);
            if (wrongVariant) refuse("invalid_value", `${starter.name} is a ${starter.variant?.replace(/_/g, " ")} type; ${coreElementName(wrongVariant)} isn't one`, [wrongVariant.id]);
            // A starter type the model doesn't have yet comes with the change, so one Undo takes both away.
            if (!peerReads(ELEMENT_TYPES_FEATURE)) refuse("invalid_value", `The type ${starter.name} can't be added yet: the model server this model is open on is an older version that doesn't store element types. Try again once the server is updated`);
            const record = starterTypeRecord(starter);
            working[record.id] = record;
            touched.push(record.id);
            found = record;
            adopted = `Added the type ${starter.name} (${starter.description}) from the starter list`;
          }
          const type = found;
          if (!type) refuse("element_not_found", `${command.typeId} isn't a type in this model`);
          const self = targets.find((t) => t.id === type.id);
          if (self) refuse("invalid_value", `${coreElementName(self)} can't be its own type`, [type.id]);
          if (type.kind === "element_type" && type.forKinds) {
            const wrong = targets.find((t) => !type.forKinds?.includes(t.kind));
            if (wrong) refuse("invalid_value", `${type.name} is a type for ${type.forKinds.map((k) => `${k}s`).join(" and ")}; ${coreElementName(wrong)} is a ${wrong.kind}`, [wrong.id]);
          }
        }
        // Every typed core kind takes its new type's name and stated drawn size (as creating an element of that type would).
        // An element that already has this type keeps its current size, so retyping a mixed selection never undoes a hand-set size.
        const rawType = command.typeId === null ? null : (working[asElementId(command.typeId)] ?? reader.find(asElementId(command.typeId)));
        const newType = rawType?.kind === "element_type" ? rawType : null;
        const drawnSize = elementTypeSize(newType);
        let resizedWalls = 0;
        let wallThicknessMm: number | undefined;
        let resizedOther = 0;
        for (const el of targets) {
          const base = current(el);
          if (command.typeId === null) {
            const cleared = clearElementType(base);
            if (base.kind === "opening" && cleared.kind === "opening" && openingSillMm(cleared, working) !== openingSillMm(base, working)) {
              checkResizedOpening(cleared, cleared.width, cleared.height, working, model);
            }
            write(el, cleared);
            continue;
          }
          const applied = applyElementType(base, asElementId(command.typeId), newType, drawnSize, working, model);
          // A type can name a profile without declaring a rectangular size. The
          // effective section (including an instance override) sets the stored box.
          const typed = applied.next;
          const next = base.typeId !== command.typeId && (typed.kind === "beam" || typed.kind === "column") ? applyCatalogueBox(typed, working) : typed;
          if (applied.resized || next !== typed) {
            if (applied.wallThicknessMm !== undefined) {
              resizedWalls++;
              wallThicknessMm = applied.wallThicknessMm;
            } else resizedOther++;
          }
          write(el, next);
        }
        const totalResized = resizedWalls + resizedOther;
        const resizedWords =
          resizedWalls > 0 && resizedOther === 0 && wallThicknessMm !== undefined
            ? `; ${resizedWalls === 1 ? "the wall is" : `the ${resizedWalls} walls are`} now ${fineLengthText(wallThicknessMm, unitSystemOf(model))} thick`
            : totalResized > 0
              ? `; resized ${plural(totalResized, "element")} to match`
              : "";
        summary = command.typeId === null ? `Cleared the type of ${plural(targets.length, "element")}` : `Set the type of ${plural(targets.length, "element")}${resizedWords}${adopted ? `. ${adopted}` : ""}`;
        break;
      }
      case "set_element_values": {
        const rawValues = command.values ?? {};
        const textReplace = command.textReplace ?? {};
        const totalKeys = Object.keys(rawValues).length + Object.keys(textReplace).length;
        if (totalKeys === 0 || totalKeys > 80) refuse("invalid_value", "Give between 1 and 80 values or textReplace entries.");
        for (const k of Object.keys(textReplace)) {
          if (k in rawValues) refuse("invalid_value", `Pass either values.${k} or textReplace.${k}, not both.`);
        }
        const targets = ids.map((id) => {
          const found = reader.find(asElementId(id));
          if (found && (found.kind === "ceiling" || !isCoreElement(found) && !isClassifiedElement(found) && found.kind.includes("."))) {
            return found;
          }
          return valuesTarget(reader, id);
        });
        const resolveChangesFor = (el: BimElement, existingValues: Readonly<Record<string, ParamValue>>): Record<string, ParamValue | null> => {
          const merged: Record<string, ParamValue | null> = { ...rawValues };
          for (const [k, ops] of Object.entries(textReplace)) {
            const cur = existingValues[k];
            if (typeof cur !== "string") {
              refuse("invalid_value", `${el.id} has no text value for "${k}" to patch.`, [el.id]);
            }
            merged[k] = applyTextReplaces(cur, ops, `${el.id}.${k}`, [el.id]);
          }
          return merged;
        };
        let redrawn = 0;
        const openingSillEdits = new Map<ElementId, Opening>();
        const openingCutEdits = new Map<ElementId, Opening>();
        const changedSillTypes = new Set<ElementId>();
        const clearedSections = new Set<ElementId>();
        const typeValueEdits = new Map<ElementId, Readonly<Record<string, ParamValue | null>>>();
        const changedShapeTypes = new Set<ElementId>();
        for (const el of targets) {
          if (el.kind === "part") {
            const effValues = resolveChangesFor(el, el.values);
            for (const [k, v] of Object.entries(effValues)) {
              const why = packPartValueRefusal(model, el, k, v);
              if (why) refuse("invalid_value", why, [el.id]);
            }
            const hasPackKey = Object.keys(effValues).some((k) => PACK_PARAMETER_KEY.test(k));
            if (hasPackKey && !peerReads(PARTS_PACK_VALUES_FEATURE)) refuse("invalid_value", `${elementName(el)} can't take pack parameters yet: the model server this model is open on is an older version that doesn't store them. Try again once the server is updated`, [el.id]);
            if (Object.values(effValues).some((v) => typeof v === "string" && v.length > PARAM_TEXT_DEFAULT_MAX) && !peerReads(PARTS_LONG_TEXT_VALUES_FEATURE)) {
              refuse("invalid_value", `${elementName(el)} can't store text values longer than ${PARAM_TEXT_DEFAULT_MAX} characters yet: the model server is an older version. Try again once the server is updated`, [el.id]);
            }
            const values: Record<string, ParamValue> = { ...el.values };
            for (const [k, v] of Object.entries(effValues)) {
              if (v === null) delete values[k];
              else values[k] = v;
            }
            write(el, { ...el, values });
            continue;
          }
          if (!isCoreElement(el) && !isClassifiedElement(el)) {
            const raw = el as BimElement & { readonly values?: Record<string, ParamValue> };
            const effValues = resolveChangesFor(el, raw.values ?? {});
            const geomWhy = geometryValueRefusal(el, effValues, model.elements);
            if (geomWhy) refuse("invalid_value", geomWhy, [el.id]);
            const values: Record<string, ParamValue> = { ...(raw.values ?? {}) };
            for (const [k, v] of Object.entries(effValues)) {
              if (typeof v === "string" && v.length > PARAM_TEXT_DEFAULT_MAX) refuse("invalid_value", `${k} must be at most ${PARAM_TEXT_DEFAULT_MAX} characters`, [el.id]);
              if (v === null) delete values[k];
              else values[k] = v;
            }
            const next = Object.keys(values).length === 0 ? without(raw as never, "values") : { ...raw, values };
            write(el as never, next as never);
            continue;
          }
          const base = current(el);
          const effValues = resolveChangesFor(el, base.values ?? {});
          const geomWhy = geometryValueRefusal(base, effValues, model.elements);
          if (geomWhy) refuse("invalid_value", geomWhy, [base.id]);
          const values: Record<string, ParamValue> = { ...(base.values ?? {}) };
          for (const [k, v] of Object.entries(effValues)) {
            if (typeof v === "string" && v.length > PARAM_TEXT_DEFAULT_MAX) refuse("invalid_value", `${k} must be at most ${PARAM_TEXT_DEFAULT_MAX} characters`, [el.id]);
            if (v === null) delete values[k];
            else values[k] = v;
          }
          const valued = Object.keys(values).length === 0 ? without(base, "values") : { ...base, values };
          const fields = memberSectionFields(valued);
          if (fields.some((key) => effValues[key] === null)) clearedSections.add(el.id);
          const drawn = (valued.kind === "column" || valued.kind === "beam") && (base.kind === "column" || base.kind === "beam") ? drawnFromSection(valued, base, effValues, reader) : valued;
          if (drawn !== valued) redrawn++;
          // Discard a superseded outline even if the new section has the same outer dimensions.
          const choose = fields.some((key) => typeof effValues[key] === "string");
          const next = choose && (drawn.kind === "beam" || drawn.kind === "column") ? applyCatalogueBox(drawn, working) : drawn;
          write(el, next);
          if (next.kind === "element_type" && memberCatalogues().some((c) => [c.field, ...(c.detailFields ?? [])].some((key) => effValues[key] !== undefined))) typeValueEdits.set(next.id, effValues);
          if (next.kind === "opening" && Object.values(OPENING_CUT_KEYS).some((k) => effValues[k] !== undefined)) {
            const cutWhy = openingCutValuesProblem(next.openingType.replace(/_/g, " "), effValues);
            if (cutWhy) refuse("invalid_value", cutWhy, [next.id]);
            openingCutEdits.set(next.id, next);
          }
          // Clearing a round shape can activate previously ignored rectangular extensions.
          if (effValues[OPENING_SHAPE_KEY] !== undefined) {
            if (next.kind === "element_type") changedShapeTypes.add(next.id);
            if (next.kind === "opening" && next.openingType === "opening") {
              if (next.typeId !== undefined) reader.find(next.typeId);
              if (hasOpeningCut(next, working)) openingCutEdits.set(next.id, next);
            }
          }
          const sill = effValues[OPENING_SILL_KEY];
          if (next.kind === "opening" && sill !== undefined) {
            if (sill === null && next.typeId !== undefined) reader.find(next.typeId);
            openingSillEdits.set(next.id, next);
          } else if (next.kind === "element_type" && sill !== undefined && next.values?.[OPENING_SILL_KEY] !== base.values?.[OPENING_SILL_KEY]) {
            changedSillTypes.add(next.id);
          }
        }
        // Choosing a section on a type chooses it for the members that take it from the type: it replaces their own
        // outlines too, as the same edit on a member does (undo brings them back).
        if (typeValueEdits.size > 0) {
          for (const member of [...elementsOfKind(working, "beam"), ...elementsOfKind(working, "column")]) {
            const edit = member.typeId === undefined ? undefined : typeValueEdits.get(member.typeId);
            // A member that names its own section keeps it: the type's choice isn't its.
            if (!edit || (member.kind === "beam" && !member.sectionOutline && member.widthMm === undefined && member.depthMm === undefined)) continue;
            const inherited = memberSectionFields(member).filter((field) => member.values?.[field] === undefined);
            if (member.sectionOutline && inherited.some((key) => edit[key] === null)) clearedSections.add(member.id);
            if (!typeEditResections(member, edit)) continue;
            const next = applyCatalogueBox(member, working);
            if (next === member) continue;
            reader.find(member.id);
            writable(member);
            write(member, current(next));
          }
        }
        // Removing an override may expose an incompatible inherited weight. Check
        // after the whole batch so clearing the type in the same edit works.
        for (const id of clearedSections) {
          const member = working[id];
          if (member?.kind !== "beam" && member?.kind !== "column") continue;
          reader.find(id);
          if (member.typeId) reader.find(member.typeId);
          if (!member.sectionOutline) {
            // A cleared instance override takes its box from the final type,
            // unless that section was also cleared in this batch.
            const type = member.typeId ? working[member.typeId] : undefined;
            if (type?.kind === "element_type" && memberSectionFields(member).some((key) => member.values?.[key] === undefined && typeof type.values?.[key] === "string")) {
              working[id] = applyCatalogueBox(member, working);
            }
            continue;
          }
          const wrong = incompatibleSection(member, working);
          if (wrong) refuse("invalid_value", `Clearing the section would give this outline the incompatible section ${wrong.name}. Choose that section explicitly to replace the outline.`, [id]);
        }
        // A clear may inherit from a type also edited by this command. Check
        // wall fit against the complete draft before returning any writes.
        if (changedSillTypes.size || changedShapeTypes.size) {
          // Query the kind index once for the batch. An explicit instance value masks the type.
          for (const opening of elementsOfKind(working, "opening")) {
            if (opening.typeId === undefined) continue;
            if (changedSillTypes.has(opening.typeId) && opening.values?.[OPENING_SILL_KEY] === undefined) {
              reader.find(opening.id);
              openingSillEdits.set(opening.id, opening);
            }
            if (changedShapeTypes.has(opening.typeId) && opening.openingType === "opening" && opening.values?.[OPENING_SHAPE_KEY] === undefined && hasOpeningCut(opening, working)) {
              reader.find(opening.id);
              openingCutEdits.set(opening.id, opening);
            }
          }
        }
        for (const opening of openingSillEdits.values()) {
          const host = reader.find(asElementId(opening.hostId));
          const what = `${opening.openingType.replace(/_/g, " ")}${opening.mark ? ` ${opening.mark}` : ""}`;
          const { problem } = openingWallFit(opening, working, {
            what,
            heightMm: opening.height,
            hostName: host && (isCoreElement(host) || isClassifiedElement(host)) ? elementName(host) : "its wall",
            hostHeightMm: host?.kind === "wall" ? host.height : null,
            units: unitSystemOf(model),
            rejectNonLengthSill: true,
          });
          if (problem) refuse("invalid_value", problem, [opening.id]);
          // Its hole moves with it: still inside its wall (not below its base), and clear of any hole reaching past its opening.
          const now = working[opening.id];
          if (now?.kind === "opening") checkOpeningHole(now, working, model, {}, { onlyReach: true });
        }
        // A hole that now reaches further must still fit its wall and stay clear of the other openings in it.
        for (const opening of openingCutEdits.values()) {
          reader.find(asElementId(opening.hostId));
          checkOpeningHole(opening, working, model);
        }
        summary = `Set ${plural(totalKeys, "value")} on ${plural(targets.length, "element")}${redrawn > 0 ? `; redrew ${plural(redrawn, "member")} from ${redrawn === 1 ? "its section" : "their sections"}` : ""}`;
        break;
      }
      case "set_element_placement": {
        const raw = reader.get(asElementId(command.elementId));
        if (command.placement !== null && !isCoreElement(raw)) {
          const moved = relocatedAddOnRecord(reader, raw, command.placement, command.heightMm);
          if (moved) {
            write(raw as never, moved as never);
            summary = `Placed ${command.elementId} again`;
            break;
          }
        }
        const el = core()[0];
        if (!el) refuse("element_not_found", `${command.elementId} doesn't exist`);
        const base = current(el);
        if (command.placement === null) {
          write(el, without(base, "placement"));
          summary = `Cleared the placement of ${coreElementName(el)}`;
          break;
        }
        const p = toPlacement(command.placement);
        checkPlacement(reader, el, p);
        const tied = withTopOrHeight(reader, placed(base, p), command.heightMm, base);
        // Unbound now: the body profile its surfaces gave goes with them.
        const next = tied.kind === "wall" && tied.bodyProfile !== undefined && !surfaceBoundPlacement(tied) ? withoutProfile(tied) : tied;
        write(el, next);
        summary = p.kind === "line" && p.topSurface ? `${coreElementName(el)}'s top now runs to ${surfaceBindingWords(p.topSurface)}` : (p.kind === "line" || p.kind === "point") && p.topLevelId !== undefined ? `${coreElementName(el)} now runs up to ${levelName(reader, p.topLevelId)}` : command.heightMm !== undefined ? `${coreElementName(el)} is now ${next.kind === "component" && next.height !== undefined ? fineLengthText(next.height, unitSystemOf(model)) : lengthText(Math.round(command.heightMm), unitSystemOf(model))} tall${el.kind === "component" ? "" : ", not tied to a level"}` : `Placed ${coreElementName(el)} as ${p.kind === "area" ? "an area" : `a ${p.kind}`}`;
        break;
      }
      case "set_element_thickness": {
        const targets = core();
        const t = roundDim(command.thicknessMm);
        for (const el of targets) {
          const base = current(el);
          if (base.kind === "slab") write(el, { ...base, thickness: t });
          else if (base.kind === "wall") write(el, withWallThickness(base, t));
          else refuse("wrong_kind", `${coreElementName(el)} has no thickness to set; floors and walls do`, [el.id]);
        }
        summary = `Set ${plural(targets.length, "element")} to ${fineLengthText(t, unitSystemOf(model))} thick`;
        break;
      }
      case "set_opening_size": {
        if (command.widthMm === undefined && command.heightMm === undefined) refuse("invalid_value", "Give the new width, the new height, or both");
        const units = unitSystemOf(model);
        const len = (mm: number): string => lengthText(mm, units);
        const targets = core();
        const authored: AuthoredWrite[] = [];
        for (const el of targets) {
          const base = current(el);
          if (base.kind !== "opening") refuse("wrong_kind", `${coreElementName(el)} isn't a door, window or opening; set_opening_size only resizes those`, [el.id]);
          const what = `${base.openingType.replace(/_/g, " ")}${base.mark ? ` ${base.mark}` : ""}`;
          const width = command.widthMm ?? base.width;
          const height = command.heightMm ?? base.height;
          if (base.typeId) reader.find(base.typeId);
          if (roundOpening(base, working) && (command.widthMm === undefined || command.heightMm === undefined || width !== height))
            refuse("invalid_value", "For a round opening, set both width and height to the new diameter", [el.id]);
          const host = reader.find(asElementId(base.hostId));
          const line = host ? hostLineOf(host, working) : null;
          if (!host || !line) refuse(host ? "wrong_kind" : "element_not_found", `The ${what} needs a wall before it can be resized`, [el.id]);
          const hostName = isCoreElement(host) || isClassifiedElement(host) ? elementName(host) : "its wall";
          const wallLength = Math.hypot(line.end.x - line.start.x, line.end.y - line.start.y);
          if (base.offset - width / 2 < -0.5 || base.offset + width / 2 > wallLength + 0.5) refuse("invalid_value", `The ${what} would be ${len(width)} wide, which runs past the end of ${hostName} (${len(wallLength)} long). Move it along the wall first or make it narrower`, [el.id]);
          const { problem } = openingWallFit(base, working, { what, heightMm: height, hostName, hostHeightMm: host.kind === "wall" ? host.height : null, units });
          if (problem) refuse("invalid_value", problem, [el.id]);
          if (command.widthMm !== undefined) authored.push({ elementId: el.id, field: "width", value: width });
          if (command.heightMm !== undefined) authored.push({ elementId: el.id, field: "height", value: height });
          write(el, { ...base, width, height });
        }
        for (const id of ids) {
          const now = working[id];
          if (now?.kind === "opening") checkOpeningHole(now, working, model, {}, { resize: reader });
        }
        const first = targets[0];
        const size = [command.widthMm !== undefined ? `${len(command.widthMm)} wide` : "", command.heightMm !== undefined ? `${len(command.heightMm)} tall` : ""].filter(Boolean).join(" and ");
        summary = targets.length === 1 && first ? `${coreElementName(first)} is now ${size}` : `Made ${plural(targets.length, "opening")} ${size}`;
        return finish(reader, working, touched, authored, () => authored.map((edit) => ({ kind: "field_equals" as const, ...edit })), { summary: [summary] });
      }
      case "lock_elements":
      case "unlock_elements": {
        const targets = core();
        for (const el of targets) {
          const base = current(el);
          if (command.type === "lock_elements") write(el, { ...base, locked: { state: command.state, reason: command.reason, ...(context.actorId !== undefined ? { by: context.actorId } : {}) } });
          else if (el.locked !== undefined) write(el, without(base, "locked"));
        }
        const first = targets[0];
        if (touched.length === 0) refuse("invalid_value", targets.length === 1 && first ? `${coreElementName(first)} isn't locked` : "None of those elements is locked");
        summary = command.type === "lock_elements" ? `Locked ${plural(targets.length, "element")} as ${command.state === "existing" ? "existing conditions" : "issued work"}` : `Unlocked ${plural(touched.length, "element")}`;
        return withLockChange(touched, () => finish(reader, working, touched, [], () => [], { summary: [summary] }));
      }
    }
    return finish(reader, working, touched, [], () => [], { summary: [summary] });
  });
}

/** For callers that hold a record, not a model: whether it carries any element-core field. */
export function hasElementCore(el: BimElement): boolean {
  return isCoreElement(el) && (el.classId !== undefined || el.typeId !== undefined || el.values !== undefined || el.placement !== undefined || el.locked !== undefined || el.provenance !== undefined);
}
