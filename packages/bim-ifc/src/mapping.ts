import type { BimElement, ClassId, ClassIndex, ObjectClass, ObjectClassIfc, PartExportClass, PartTypeDefinition, Registry } from "@permitzip/bim-kernel";
import { kindRowOf } from "@permitzip/bim-kernel";
import { partEntity, partHomes } from "./part-entities";
import { ifcEntityName, isInstantiableEntity, predefinedTypes } from "./schema-ifc4x3";

/**
 * Which IFC entity an element is written as, read from the class registry
 * (`ObjectClass.ifc`): the element's most specific class, then the nearest
 * ancestor with a hint. A pack or firm class with a hint exports with no
 * change here. No class, no hint, or a name the schema doesn't have:
 * `IfcBuildingElementProxy`, with the reason in the report.
 *
 * Two refinements read the kernel's own element fields, not a trade: a
 * generic flow fitting or segment becomes the duct, pipe or cable carrier
 * subtype its run domain names (one class covers every run fitting), and a
 * component's category picks the covering, plate or member it is. A third
 * reads a part's type: a part of a category's built-in class is written as
 * what its type says it is (`part-entities.ts`).
 */

export interface ResolvedIfcClass {
  readonly classId: ClassId | null;
  readonly classLabel: string | null;
  /** The schema's spelling, instantiable. */
  readonly entity: string;
  /** A member of the entity's enumeration, or null to leave it unset. */
  readonly predefinedType: string | null;
  /** An imported occurrence may inherit its classification from the type or supply its own. */
  readonly typePredefinedType?: string;
  readonly objectType: string | null;
  /** The type object entity, or null when the entity has none in the schema. */
  readonly typeEntity: string | null;
  /** Why the element is a proxy or its hint was adjusted; null when the hint was used as written. */
  readonly note: string | null;
}

export const PROXY = "IfcBuildingElementProxy";

/** The class an element is written as: a pack or library class before a built-in one, then the deepest, then by id. */
export function primaryClass(registry: Registry, index: ClassIndex, el: BimElement): ObjectClass | null {
  let best: ObjectClass | null = null;
  let bestRank: readonly [number, number, string] | null = null;
  for (const id of index.classesOf(el.id)) {
    const cls = registry.getClass(id);
    if (!cls) continue;
    const rank = [cls.source === "builtin" ? 0 : 1, registry.ancestors(id).length, id] as const;
    if (!bestRank || rank[0] > bestRank[0] || (rank[0] === bestRank[0] && (rank[1] > bestRank[1] || (rank[1] === bestRank[1] && rank[2] < bestRank[2])))) {
      best = cls;
      bestRank = rank;
    }
  }
  return best;
}

function hintOf(registry: Registry, cls: ObjectClass): { readonly hint: ObjectClassIfc; readonly owner: ObjectClass } | null {
  for (const id of registry.ancestors(cls.id)) {
    const owner = registry.getClass(id);
    if (owner?.ifc) return { hint: owner.ifc, owner };
  }
  return null;
}

const RUN_DOMAIN_FITTING: Readonly<Record<string, string>> = { duct: "IfcDuctFitting", pipe: "IfcPipeFitting", conduit: "IfcCableCarrierFitting" };
const FITTING_ENTITIES: ReadonlySet<string> = new Set(Object.values(RUN_DOMAIN_FITTING).map((sub) => sub.toUpperCase()));
const GENERAL_FITTING: readonly string[] = ["IfcFlowFitting"];
const NOT_GENERAL: readonly string[] = [];
/**
 * IFC4 furniture: IfcFurnishingElement's own subtypes. IFC2X3 files write the furnishing element; IFC4 tools, and
 * this exporter, write IfcFurniture. A class homed on the furnishing element takes both.
 */
const FURNISHING_SUBTYPES: ReadonlySet<string> = new Set(["IFCFURNITURE", "IFCSYSTEMFURNITUREELEMENT"]);
const GENERAL_FURNISHING: readonly string[] = ["IfcFurnishingElement"];
/**
 * The more general entities a product's entity also is, nearest first, for
 * the importer's reverse class map (`ImportProduct.generalEntities`). The
 * other way round from `refine` below: what one class writes as the fitting
 * entity for a run's domain, or a part category's class as the entity its
 * part is, comes back to that class, unless a class homed on the specific
 * entity takes it first.
 */
export function generalEntitiesOf(entity: string, predefinedType: string | null = null): readonly string[] {
  if (FITTING_ENTITIES.has(entity.toUpperCase())) return GENERAL_FITTING;
  if (FURNISHING_SUBTYPES.has(entity.toUpperCase())) return GENERAL_FURNISHING;
  const homes = partHomes(entity, predefinedType);
  return homes.length > 0 ? homes : NOT_GENERAL;
}
/**
 * The products that aren't physical elements of the building: places and zones, grids and alignments, ports,
 * openings and other features cut from an element, annotations, structural analysis items and virtual elements. Nor
 * the ground (terrain, strata, earthworks), nor what is held inside another element (reinforcement, bolts): a box
 * would stand over or in what is really there.
 * IFC 4.3 ADD2 and IFC2X3 names, upper case: none of these comes in as a box when no class takes it.
 */
const NOT_PHYSICAL = /^IFC(SITE|BUILDING|BUILDINGSTOREY|SPACE|SPATIALZONE|EXTERNALSPATIALELEMENT|SPATIAL\w*|FACILITY\w*|BRIDGE\w*|ROAD\w*|RAILWAY\w*|MARINE\w*|TUNNEL\w*|ZONE|GRID|GRIDAXIS|ALIGNMENT\w*|REFERENT|LINEARPOSITIONINGELEMENT|POSITIONINGELEMENT|\w*PORT|OPENINGELEMENT|OPENINGSTANDARDCASE|VOIDINGFEATURE|PROJECTIONELEMENT|SURFACEFEATURE|EARTHWORKSCUT|FEATUREELEMENT\w*|ANNOTATION|PROXY|STRUCTURAL\w*|VIRTUALELEMENT|REINFORC\w*|TENDON\w*|\w*FASTENER|CIVILELEMENT|GEOGRAPHICELEMENT|GEO(MODEL|SLICE|TECHNICAL\w*)|BOREHOLE|\w*STRATUM|EARTHWORKS\w*)$/i;

/**
 * Whether a product of this entity is a physical element, one that may come in as a box of its size when no class
 * takes it (`ImportProduct.physical`). The reader also leaves out a whole that other elements are aggregated into.
 */
export function isPhysicalEntity(entity: string): boolean {
  return !NOT_PHYSICAL.test(entity);
}
const RUN_DOMAIN_SEGMENT: Readonly<Record<string, string>> = { duct: "IfcDuctSegment", pipe: "IfcPipeSegment", conduit: "IfcCableCarrierSegment" };
/** A riser's `service` (NetworkService) as a run domain. */
const NETWORK_SERVICE_DOMAIN: Readonly<Record<string, string>> = { air: "duct", water: "pipe", sprinkler: "pipe", power: "conduit" };
/** Fitting shapes as IfcDuctFittingTypeEnum / IfcPipeFittingTypeEnum members (both enumerations share these). */
const FITTING_TYPE_PREDEFINED: Readonly<Record<string, string>> = { elbow: "BEND", offset: "BEND", transition: "TRANSITION", tap: "JUNCTION", tee: "JUNCTION", wye: "JUNCTION", cap: "OBSTRUCTION" };
const COMPONENT_CATEGORY: Readonly<Record<string, { readonly entity: string; readonly predefinedType?: string }>> = {
  furniture: { entity: "IfcFurniture" },
  casework: { entity: "IfcFurniture", predefinedType: "USERDEFINED" },
  ceiling: { entity: "IfcCovering", predefinedType: "CEILING" },
  floor_finish: { entity: "IfcCovering", predefinedType: "FLOORING" },
  curtain_panel: { entity: "IfcPlate", predefinedType: "CURTAIN_PANEL" },
  mullion: { entity: "IfcMember", predefinedType: "MULLION" },
  footing: { entity: "IfcFooting" },
  pile: { entity: "IfcPile" },
  rebar: { entity: "IfcReinforcingBar", predefinedType: "NOTDEFINED" },
  pedestal: { entity: "IfcFooting", predefinedType: "USERDEFINED" },
};

function field(el: BimElement, key: string): string | null {
  const v: unknown = Reflect.get(el, key);
  return typeof v === "string" ? v : null;
}

/** What a part's type holds that says what it is. */
export type PartTypeFacts = Pick<PartTypeDefinition, "familyName" | "typeValues"> & Partial<Pick<PartTypeDefinition, "category" | "source">>;

function refine(entity: string, el: BimElement, hint: ObjectClassIfc, partType: PartTypeFacts | null): { entity: string; predefinedType?: string; objectType?: string; ownType?: true } {
  const upper = entity.toUpperCase();
  if (el.kind === "part" && partType) {
    // The hint's type entity is its own entity's, so a part written as another entity takes that entity's type.
    const part = partEntity(entity, partType.typeValues, partType.familyName);
    if (part) return { entity: part.entity, predefinedType: part.predefinedType, ...(part.predefinedType === "USERDEFINED" ? { objectType: partType.familyName } : {}), ownType: true };
  }
  if (upper === "IFCFLOWFITTING") {
    const sub = RUN_DOMAIN_FITTING[field(el, "domain") ?? ""];
    if (sub) {
      const shape = field(el, "fittingType") ?? "";
      const pt = FITTING_TYPE_PREDEFINED[shape];
      return { entity: sub, ...(pt ? { predefinedType: pt } : { predefinedType: "USERDEFINED", objectType: field(el, "label") ?? shape }) };
    }
  }
  if (upper === "IFCFLOWSEGMENT") {
    const domain = field(el, "domain") ?? NETWORK_SERVICE_DOMAIN[field(el, "service") ?? ""] ?? "";
    const sub = RUN_DOMAIN_SEGMENT[domain];
    if (sub) return { entity: sub };
  }
  if (upper === "IFCFURNISHINGELEMENT" && el.kind === "component") {
    const sub = COMPONENT_CATEGORY[field(el, "category") ?? ""];
    if (sub) return { entity: sub.entity, ...(sub.predefinedType ? { predefinedType: sub.predefinedType } : {}), ...(sub.predefinedType === "USERDEFINED" ? { objectType: field(el, "category") ?? "" } : {}) };
  }
  return { entity, ...(hint.predefinedType ? { predefinedType: hint.predefinedType } : {}), ...(hint.objectType ? { objectType: hint.objectType } : {}) };
}

function typeEntityFor(entity: string, hinted: string | undefined): string | null {
  if (hinted && isInstantiableEntity(hinted)) return ifcEntityName(hinted);
  const guess = `${entity}Type`;
  return isInstantiableEntity(guess) ? ifcEntityName(guess) : null;
}

// Only concrete pairs for which the element and type writers supply every mandatory attribute.
// Older inputs use the buildingSMART IFC4 and IFC2X3 enum domains. The target writer always
// checks IFC4X3_ADD2, including when the source name exists in both editions. `null`: a class new in IFC4X3, kept only
// from an IFC4X3 file.
const olderClasses = (values: string): ReadonlySet<string> => new Set(values.split(" "));
const BOX_CLASSES = new Map<string, ReadonlySet<string> | null>([
  ["IfcMember", olderClasses("BRACE CHORD COLLAR MEMBER MULLION PLATE POST PURLIN RAFTER STRINGER STRUT STUD")],
  ["IfcPlate", olderClasses("CURTAIN_PANEL SHEET")],
  ["IfcCovering", olderClasses("CEILING CLADDING FLOORING INSULATION MEMBRANE MOLDING ROOFING SKIRTINGBOARD SLEEVING WRAPPING")],
  ["IfcBuildingElementPart", olderClasses("INSULATION PRECASTPANEL")],
  ["IfcRampFlight", olderClasses("SPIRAL STRAIGHT")],
  ["IfcStairFlight", olderClasses("CURVED FREEFORM SPIRAL STRAIGHT WINDER")],
  ["IfcDiscreteAccessory", olderClasses("ANCHORPLATE BRACKET SHOE")],
  ["IfcTrackElement", null],
  ["IfcCourse", null],
  ["IfcRailing", olderClasses("BALUSTRADE GUARDRAIL HANDRAIL")],
]);

/**
 * The classes whose body of several separate solids (a railing's posts, rails and balusters) is read piece by piece,
 * so the product can come in as one part of all its exact pieces. Others keep reading a body as one solid.
 */
export const PIECED_ENTITIES: ReadonlySet<string> = new Set(["IfcRailing"]);

/** Shared by the source reader and the exporter. Stored provenance alone never selects a STEP entity. */
export function boxClass(entity: string, values: PartExportClass, schema = "IFC4X3_ADD2"): Pick<ResolvedIfcClass, "entity" | "typeEntity" | "predefinedType" | "typePredefinedType"> | null {
  const older = BOX_CLASSES.get(entity);
  if (older === undefined || !isInstantiableEntity(entity)) return null;
  if (!/^IFC4X3(?:_ADD[12])?$/.test(schema)) {
    if (!older) return null;
    const legacy = /^IFC2X3(?:_TC1)?$/.test(schema);
    if (!legacy && !/^IFC4(?:_ADD[12])?$/.test(schema)) return null;
    for (const value of [values.occurrence, values.type]) {
      if (value === null || value === "NOTDEFINED") continue;
      if (!older.has(value) || (legacy && (value === "MOLDING" || value === "SKIRTINGBOARD"))) return null;
    }
  }
  const typeEntity = typeEntityFor(entity, undefined);
  if (!typeEntity) return null;
  const { occurrence, type } = values;
  // USERDEFINED needs ObjectType or ElementType labels that this path cannot promise to retain.
  if (occurrence === "USERDEFINED" || type === "USERDEFINED" || !predefinedTypes(typeEntity).has(type)) return null;
  if (occurrence !== null && !predefinedTypes(entity).has(occurrence)) return null;
  if (occurrence && occurrence !== "NOTDEFINED" && type !== "NOTDEFINED" && occurrence !== type) return null;
  return { entity, typeEntity, predefinedType: occurrence, typePredefinedType: type };
}

/**
 * Whether a class is the generic model the unclassed come in through, or a child of it that is written as the same
 * bare proxy (a frame piece classed as structure is still the plate it came in as). A child that names what it is
 * written as (a predefined or object type of its own) keeps that.
 */
function isGenericModel(registry: Registry, cls: ObjectClass, hint: ObjectClassIfc): boolean {
  if (hint.entity !== PROXY || hint.predefinedType !== undefined || hint.objectType !== undefined) return false;
  return registry.ancestors(cls.id).some((id) => {
    const home = registry.getClass(id);
    return home?.source === "builtin" && home.ifc?.takesUnclassed === true;
  });
}

/**
 * Resolve the entity, predefined type, object type and type entity one element is written as. `partType`: a part's
 * type, read when its class is a part category's built-in one, so the part is written as what it is.
 */
export function resolveIfcClass(registry: Registry, index: ClassIndex, el: BimElement, partType: PartTypeFacts | null = null, routeHint?: ObjectClassIfc): ResolvedIfcClass {
  const cls = primaryClass(registry, index, el);
  const home = cls ? hintOf(registry, cls) : null;
  const hint = routeHint ?? home?.hint;
  const base = { classId: cls?.id ?? null, classLabel: cls?.label ?? null };
  if ((!cls && !routeHint) || !hint) {
    return { ...base, entity: PROXY, predefinedType: "USERDEFINED", objectType: cls?.label ?? el.kind, typeEntity: "IfcBuildingElementProxyType", note: cls ? `class ${cls.id} has no IFC entity` : `no class recognises a ${el.kind}` };
  }
  if (!routeHint && el.kind === "part" && cls && isGenericModel(registry, cls, hint) && partType?.category === "generic") {
    const source = partType.source;
    if (source?.kind === "ifc" && source.exportClass) {
      const checked = boxClass(source.entity, source.exportClass);
      if (checked) return { ...base, ...checked, objectType: null, note: null };
    }
  }
  const refined = refine(hint.entity, el, hint, home?.owner.source === "builtin" ? partType : null);
  const entity = ifcEntityName(refined.entity);
  if (!entity || !isInstantiableEntity(entity)) {
    return { ...base, entity: PROXY, predefinedType: "USERDEFINED", objectType: cls?.label ?? el.kind, typeEntity: "IfcBuildingElementProxyType",
      note: `${cls ? `class ${cls.id}` : "the route profile"} names ${hint.entity}, which IFC4X3_ADD2 has no element entity called` };
  }
  const members = predefinedTypes(entity);
  const byKind = home && kindRowOf(el.kind)?.ifcPredefinedType?.(el, home.owner);
  let predefinedType: string | null = byKind && ifcEntityName(byKind.entity) === entity ? byKind.predefinedType : refined.predefinedType ?? null;
  let objectType: string | null = refined.objectType ?? null;
  let note: string | null = null;
  if (predefinedType !== null && !members.has(predefinedType)) {
    note = `${predefinedType} is not a ${entity} type; written as USERDEFINED`;
    objectType = objectType ?? predefinedType;
    predefinedType = members.has("USERDEFINED") ? "USERDEFINED" : null;
  }
  if (predefinedType === "USERDEFINED" && !objectType) objectType = cls?.label ?? el.kind;
  return { ...base, entity, predefinedType, objectType, typeEntity: typeEntityFor(entity, refined.ownType ? undefined : hint.typeEntity), note };
}
