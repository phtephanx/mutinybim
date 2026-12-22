import {
  BUILDING_FALLBACK_CLASS_ID,
  MATERIAL_ID_KEY,
  DERIVED_ZONE_RULE_POINT,
  ZONE_PURPOSE_POINT,
  activeClassRegistry,
  activeServiceRegistry,
  classSolidsOf,
  componentBaseMm,
  componentHeightMm,
  rectCorners,
  keepsOwnHeight,
  drawnWidth,
  tradeSizeEnvelope,
  fieldProviderRegistry,
  hostLineOf,
  rolledLineSection,
  hostVoidsOf,
  openingCutOf,
  openingFillOffsetMm,
  ifcRelationRowsFor,
  kindNatureOf,
  kindRowOf,
  spaceBoundaryFacts,
  withPackParameters,
  buildClassIndex,
  ceilingRole,
  ceilingThicknessMm,
  isOpenToStructure,
  ceilingSlope,
  columnVerticalSpan,
  wallBaseAtMm,
  slabTop,
  readSlabEdgeThickenings,
  wallBodyProfile,
  elbowFrame,
  fittingBody,
  fittingMesh,
  insulationEnvelope,
  len3,
  ringPoint,
  flexPoints,
  flexRings,
  ifcOrganizationProperties,
  linkAdapterId,
  loadAnchorOf,
  SOLID_COMPONENTS,
  isProjectAssetRef,
  materialIn,
  materialOf,
  type MaterialDef,
  layerSetOf,
  MATERIAL_EXTERIOR_SIDE_KEY,
  resolveElementMaterial,
  hostedPoints,
  localBounds,
  mountPoint,
  mountedGeometry,
  mountedPositions,
  organizationOf,
  parameterOfParamDef,
  partModelReady,
  meshFileBodyOf,
  meshFileExact,
  partBodyMeshes,
  phaseStatusAt,
  pipeMaterialOf,
  placementOf,
  portWidthAxis,
  primaryQuantityKeyOf,
  rawRegistryWords,
  resolveConnectors,
  resolveGeometry,
  riserWidthAxis,
  segmentWidthAxis,
  serviceRoutingRules,
  siteMapConversion,
  siteOf,
  roomsOfSpace,
  spaceAreaM2,
  spaceOutlines,
  specOfSize,
  straightPiece,
  trueNorthInPlan,
  typicalOfGroup,
  zoneBoundsOf,
  type BimElement,
  type GridLine,
  type IfcRelationEndpoint,
  type Level,
  type LoadPointElement,
  type MepSystem,
  type ModelState,
  type ParamValue,
  type PartInstance,
  type PartTypeElement,
  type PortRef,
  type Registry,
  type RunFitting,
  type Ring,
  type RunInsulation,
  type RunSegment,
  type RunSize,
  type ServiceFlowUnit,
  type ServiceLink,
  type ServiceRegistry,
  type ServiceRow,
  type Space,
  type Zone,
  keptSetsCurrent,
  keptSetsOf,
  roomBody,
  roomFloorPlacement,
} from "@permitzip/bim-kernel";
import { activePackSet } from "@permitzip/bim-kernel/packs";
import { SYSTEM_SLOPE_BANDS } from "./system-slope-evidence";
import { beamDimensions, beamSectionFromTop, beamSizeComponents, catalogueSectionOf, elementTypeOf, elementTypeValue, hasSectionCatalogue, memberSectionHoleOutline, memberSectionOutline, sectionOutlineBox, sectionProperties } from "@permitzip/bim-kernel/elements";
import { LEGACY_QUANTITY_KEYS, QUANTITY_BINDINGS, fromSI, isUnitCode, toSI, unitAllowed, type LegacyQuantityKey, type UnitCode } from "@permitzip/bim-units";
import { GeometryWriter, type Section, type Vec3 } from "./geometry";
import { sortGridAxes } from "./grid-axes";
import { derivedIfcGuid, isIfcGuid, isUuid, projectNamespace, relationshipIfcGuid, uuidToIfcGuid } from "./guid";
import { PROXY, primaryClass, resolveIfcClass, type ResolvedIfcClass } from "./mapping";
import { putFittingMake } from "./fitting-params";
import { putParameterKey } from "./parameter-keys";
import { CONNECTOR_KIND, CONNECTOR_SET, ParameterHomes, PropertyBag, RATED_VOLTAGES, UNMAPPED_PARAMETER_SET, baselinePartParameter, baselineParameterHomes, isHomedPartParameter, keptSetWithoutSizes, keptValuesLeftOut, registryParameterHomes, writeSets, type ParameterHome, type PropertyInput } from "./properties";
import { ENVELOPE_THERMAL_PSET, GLAZING_AUXILIARY, GLAZING_PSET, LEGACY_GLAZING_PSET, OPENING_GLAZING_AREA, OPENING_GLAZING_AREA_HOME, OPTICAL_PROPERTIES, SEASONAL_U_PROPERTIES, SHGC_PROPERTY, THERMAL_TRANSMITTANCE, glassLabel, glassLayerCount, glazingEntity, openingThermalPset, opticalFraction, positiveGlassLength, shgcFraction } from "./glazing-pset";
import { ownAttributes, predefinedTypes, statedEnumMembers, type StatedEnumAttribute } from "./schema-ifc4x3";
import { IFC4_ARCHITECTURE_SCHEMA, IFC_LABEL_MAX, assertIfc4ArchitectureGraph, assertIfc4ArchitectureSource } from "./schema-ifc4-architecture";
import { $, bool, en, int, list, opt, real, str, serializeStep, StepGraph, StepValueError, type StepRef, type StepValue } from "./step";
import { UnitSet } from "./units";
import { StyledMaterialWriter } from "./material-style";
import { MaterialLayerWriter, flatLayerPlace, wallLayerPlace, type LayerPlace } from "./material-layers";

/**
 * Kernel model → IFC 4.3 ADD2 (KERNEL-FOUNDATION §4.3).
 *
 * Everything trade-specific is read from registries: element entities from
 * the class registry, systems from the service registry, parameters from
 * the registry's fields and the baseline parameter sets, units from
 * bim-units. The exporter itself knows only kernel element kinds (where a
 * thing is, how big it is, what it hosts) and the IFC schema.
 *
 * Deterministic: elements are visited in id order, the file's time stamp is
 * the caller's, and every GlobalId is derived from stable ids, so the same
 * model and options give the same bytes.
 */

export const IFC_SCHEMA = "IFC4X3_ADD2";
export const BIM_IFC_VERSION = "0.1.0";

export interface IfcZoneHome {
  readonly entity: "IfcZone" | "IfcSpatialZone";
  /** IfcSpatialZoneTypeEnum member for spatial zones, or USERDEFINED. */
  readonly predefinedType?: string;
  readonly objectType?: string;
}

export interface IfcExportOptions {
  readonly model: ModelState;
  readonly project: { readonly id: string; readonly name: string; readonly number?: string; readonly description?: string };
  /** Classes and fields, layered with packs and the firm library. Absent: the kernel's classes plus the pack set in force. */
  readonly registry?: Registry;
  /** Absent: the built-in service rows plus the pack set in force. */
  readonly services?: ServiceRegistry;
  /** Extra parameter homes, before the registry's and the baseline sets'. */
  readonly parameterHomes?: readonly ParameterHome[];
  /** A zone purpose's IFC home when a pack or firm states one; absent or null: the built-in table, then USERDEFINED. */
  readonly zonePurposeIfc?: (purpose: string) => IfcZoneHome | null;
  /** ISO 8601. The writer never reads a clock. */
  readonly timeStamp: string;
  readonly fileName?: string;
  readonly author?: string;
  readonly organization?: string;
}

export interface IfcExportCounts {
  readonly storeys: number;
  /** Engineers' spaces and architects' rooms. */
  readonly spaces: number;
  readonly zones: number;
  readonly systems: number;
  readonly circuits: number;
  /** Building elements (not spaces, zones, systems or ports). */
  readonly elements: number;
  readonly planned: number;
  readonly ports: number;
  readonly types: number;
  readonly assemblies: number;
  readonly propertySets: number;
  readonly quantitySets: number;
}

export interface IfcExportReport<Schema extends string = typeof IFC_SCHEMA> {
  readonly schema: Schema;
  readonly counts: IfcExportCounts;
  /** Building elements by IFC entity. */
  readonly byEntity: Readonly<Record<string, number>>;
  /** Records not written as building elements (drawings, views, types, decisions, intents, kinds no row names), by kind. */
  readonly skipped: Readonly<Record<string, number>>;
  /** Plain words: proxies and why, adjusted predefined types, duplicate imported ids. */
  readonly warnings: readonly string[];
  /**
   * Plain words about what a bounded profile left out by design, which doesn't stop it (the IFC4 architecture
   * profile stops at any warning): sets kept from imported files.
   */
  readonly notes?: readonly string[];
  /** The GlobalId each exported model record got, by its id. */
  readonly globalIds: Readonly<Record<string, string>>;
}

export interface IfcExportResult<Schema extends string = typeof IFC_SCHEMA> {
  readonly text: string;
  readonly bytes: Uint8Array;
  readonly report: IfcExportReport<Schema>;
}

/** Records the exporter writes in their own way (spatial tree, groups, ports). */
const STRUCTURE_KINDS = new Set(["organization", "site", "level", "space", "room", "zone", "mep_system", "service_link", "load_point"]);
/** Physical kinds that are drawing aids, not built things: a work plane parts are hosted on. */
const DRAWING_AID_KINDS = new Set(["mounting_plane"]);

/**
 * True when a record of `kind` is a building element the file can hold: its kind row calls it physical.
 * A document (a view, a sheet, a view template), a record (a type, a decision, a question) or an intent (a site
 * constraint, a program area) is never an IFC product, and neither is a kind no row names: nothing says what
 * it is or where it sits. New record kinds are left out by their row, with no list here to keep up.
 */
function isProductKind(kind: string): boolean {
  if (DRAWING_AID_KINDS.has(kind)) return false;
  const row = kindRowOf(kind);
  return row !== undefined && kindNatureOf(row) === "physical";
}

/** One kind of record the file left out: how many, and why, in the words a person reads. */
export interface IfcSkippedKind {
  readonly kind: string;
  readonly label: string;
  readonly count: number;
  readonly reason: string;
}

const NATURE_REASONS: Readonly<Record<string, string>> = {
  document: "A drawing or document (a view, a sheet, a schedule), not a built thing. Issue sheets as PDFs.",
  record: "A record (a type, a decision, a finding), not a built thing.",
  intent: "A design intent with no body (a constraint, a program area), not a built thing.",
};

/**
 * Why `exportIfc` left each kind in `report.skipped` out of the file, by the same rule it skipped them with: a
 * drawing aid, a ceiling open to structure, a kind whose row calls it a document, record or intent, or a kind no
 * row names. Read inside the model's pack set (as `exportTo` runs a writer), so a pack's own kinds are named.
 * Most first, then by kind.
 */
export function skippedKinds(skipped: Readonly<Record<string, number>>): IfcSkippedKind[] {
  return Object.entries(skipped)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => {
      const row = kindRowOf(kind);
      const nature = row ? kindNatureOf(row) : undefined;
      const reason = DRAWING_AID_KINDS.has(kind) ? "A drawing aid parts are placed on, not a built thing."
        : kind === "ceiling" ? "Open to structure: there is no ceiling to build."
        : !row ? "No kind row says what this record is or where it sits."
        : nature && NATURE_REASONS[nature] ? NATURE_REASONS[nature]
        : `Its kind is ${nature ?? "unknown"}, not a physical building element.`;
      return { kind, label: row?.label ?? kind, count, reason };
    })
    .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));
}

/** A run's section as a swept profile: a rectangle for rect and oval duct, a circle for round duct, pipe and conduit. */
function sectionOf(s: RunSize): Section {
  return s.shape === "rect" || s.shape === "oval" ? { width: s.width, height: s.height } : s.shape === "round" ? { diameter: s.diameter } : s.shape === "pipe" ? { diameter: s.nominalMm } : { diameter: s.tradeSizeMm };
}

/** The section a run's body is swept with: as the 3D view draws it, so a pipe at its outside diameter, not its nominal size. */
function bodySectionOf(s: RunSize): Section {
  return s.shape === "pipe" || s.shape === "conduit" ? { diameter: drawnWidth(s) } : sectionOf(s);
}

const hasFlatSides = (size: RunSize | undefined): boolean => size?.shape === "rect" || size?.shape === "oval";

/** Points around a ring, as many as a round body is drawn with. */
const WRAP_SIDES = 32;

/**
 * Join two sets of kernel rings with outward-facing triangles, including
 * annular ends. The bore stays open. A fitting uses its own local origin.
 */
function hollowTubeMesh(rings: readonly Ring[], inner: readonly Ring[], origin: Vec3) {
  const first = rings[0];
  if (!first || rings.length < 2 || rings.length !== inner.length) return null;
  const positions: number[] = [];
  const indices: number[] = [];
  const n = first.shape === "rect" ? 4 : WRAP_SIDES;
  // Ring i's point j on the outside is i*2n + j, on the inside i*2n + n + j.
  for (const [i, outside] of rings.entries()) {
    const inside = inner[i];
    if (!inside || !(len3(outside.a) > len3(inside.a) && len3(outside.b) > len3(inside.b))) return null;
    for (const r of [outside, inside]) {
      for (let j = 0; j < n; j++) {
        const p = ringPoint(r, (2 * Math.PI * j) / n + (n === 4 ? Math.PI / 4 : 0));
        positions.push(p.x - origin.x, p.y - origin.y, p.z - origin.z);
      }
    }
  }
  const o = (i: number, j: number) => i * 2 * n + (j % n);
  const w = (i: number, j: number) => i * 2 * n + n + (j % n);
  for (let i = 0; i + 1 < rings.length; i++) {
    for (let j = 0; j < n; j++) {
      indices.push(o(i, j), o(i, j + 1), o(i + 1, j + 1), o(i, j), o(i + 1, j + 1), o(i + 1, j));
      indices.push(w(i, j), w(i + 1, j + 1), w(i, j + 1), w(i, j), w(i + 1, j), w(i + 1, j + 1));
    }
  }
  const last = rings.length - 1;
  for (let j = 0; j < n; j++) {
    indices.push(o(0, j), w(0, j), w(0, j + 1), o(0, j), w(0, j + 1), o(0, j + 1));
    indices.push(o(last, j), w(last, j + 1), w(last, j), o(last, j), o(last, j + 1), w(last, j + 1));
  }
  return { positions, indices };
}

/**
 * What a pipe carries, where its stored flow counts in something other than a flow rate:
 * fixture units where a fixture's are (`MutinyBIM_FixtureUnits`), a gas load as the power it is. A flow in gallons
 * per minute is its ports' `VolumetricFlowRate` instead, as a duct's airflow is.
 */
const PIPE_LOADS: Readonly<Record<string, { readonly set: string; readonly quantity: boolean; readonly name: string; readonly unit: UnitCode; readonly as?: UnitCode }>> = {
  WFU: { set: "MutinyBIM_FixtureUnits", quantity: true, name: "SupplyFixtureUnits", unit: "WSFU" },
  DFU: { set: "MutinyBIM_FixtureUnits", quantity: true, name: "DrainageFixtureUnits", unit: "DFU" },
  // Thousands of Btu per hour have no IFC unit, so the load is written in watts, which the file's power unit is.
  MBH: { set: "MutinyBIM_Run", quantity: false, name: "GasLoad", unit: "MBH", as: "W" },
};

/**
 * The unit a pipe segment's stored `el.flow` actually holds: the primary quantity `deriveRuns` sums into `el.flow`
 * (`primaryQuantityKeyOf` → `QUANTITY_BINDINGS`), falling back to `serviceRoutingRules(...).flowUnit` when the service
 * names no primary quantity. Reading the primary quantity prevents a system like `domestic_hot_water_return` (whose
 * routing rules say `GPM` for loop sizing while load points sum `wsfu_hot` into `el.flow`) from exporting WSFU as GPM.
 */
function pipeFlowUnitOf(systemKind: string | undefined, services: ServiceRegistry): ServiceFlowUnit {
  if (!systemKind) return "";
  const row = services.byId.get(systemKind);
  if (!row || row.flowUnit === "") return "";
  const primary = primaryQuantityKeyOf(systemKind, services);
  if (primary && Object.hasOwn(QUANTITY_BINDINGS, primary)) {
    const unit = QUANTITY_BINDINGS[primary as LegacyQuantityKey].unit;
    if (unit === "WSFU") return "WFU";
    if (unit === "DFU") return "DFU";
    if (unit === "MBH") return "MBH";
    if (unit === "gpm") return "GPM";
  }
  return serviceRoutingRules(systemKind, services).flowUnit;
}

/**
 * A section with flat sides that faces straight up or down: "level and to the left" says nothing there, so its local x is
 * the width axis the kernel draws the run with (a riser takes it from the elbow that turns into it; a tap off the top
 * or bottom of a trunk lies along the trunk). Round openings need none.
 */
const needsWidthAxis = (size: RunSize | undefined, out: Vec3): boolean => hasFlatSides(size) && Math.abs(out.z) >= 0.999 * Math.hypot(out.x, out.y, out.z);

/**
 * The width axis a fitting's body is drawn with at a port that faces straight up or down: the trunk's line for a branch
 * fitting (`trunkAlong`), else the riser it joins, else what its other side leaves it. Undefined where none is needed or nothing decides.
 */
function fittingWidthAt(els: Readonly<Record<string, BimElement>>, el: RunFitting, port: RunFitting["ports"][number], trunkAlong: Vec3 | undefined): Vec3 | undefined {
  if (!needsWidthAxis(port.size, port.direction)) return undefined;
  if (trunkAlong) return trunkAlong;
  const joined = port.link ? els[port.link.elementId] : undefined;
  return (joined?.kind === "run_segment" ? riserWidthAxis(els, joined, new Set([el.id])) : null) ?? portWidthAxis(els, { elementId: el.id, port: port.id }) ?? undefined;
}

/**
 * Which way each end of a flex segment points out of it: along its curve, not along the straight line between its ends.
 * The curve's own direction at an end, from the four points nearest it (exact for the cubic flex is drawn on, whose
 * points are evenly spaced along it); the last piece of the curve when it has fewer points.
 */
function flexEnds(seg: RunSegment): { readonly start: Vec3; readonly end: Vec3 } {
  const pts = flexPoints(seg);
  const out = (p: readonly Vec3[]): Vec3 => {
    const [a, b, c, d] = p;
    if (!a || !b) return { x: 0, y: 0, z: 0 };
    // Minus the derivative at `a` of the cubic through a, b, c, d: pointing away from the rest of the curve.
    if (!c || !d) return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
    const k = (i: "x" | "y" | "z") => (11 * a[i] - 18 * b[i] + 9 * c[i] - 2 * d[i]) / 6;
    const v = { x: k("x"), y: k("y"), z: k("z") };
    return Math.hypot(v.x, v.y, v.z) > 1e-6 ? v : { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
  };
  return { start: out(pts.slice(0, 4)), end: out(pts.slice(-4).reverse()) };
}

const ZONE_PURPOSE_SPATIAL: Readonly<Record<string, string>> = {
  thermal: "THERMAL",
  ventilation: "VENTILATION",
  fire_area: "FIRESAFETY",
  smoke: "FIRESAFETY",
  sprinkler_hazard: "FIRESAFETY",
  lighting_control: "LIGHTING",
  code_clearance: "RESERVATION",
};

const PHASE_STATUS: Readonly<Record<string, string>> = { new: "NEW", existing: "EXISTING", demolished: "DEMOLISH", temporary: "TEMPORARY" };
const PORT_DOMAIN: Readonly<Record<string, string>> = { duct: "DUCT", pipe: "PIPE", electrical: "CABLE", conduit: "CABLECARRIER" };
const FLOW_DIRECTION: Readonly<Record<string, string>> = { in: "SINK", out: "SOURCE", bidirectional: "SOURCEANDSINK" };
/** ObjectType of the port a trunk has where a branch fitting leaves it, and of that fitting's port into the trunk. */
const TRUNK_BRANCH_PORT = "Branch";
const FITTING_TRUNK_PORT = "Trunk";
/** ObjectType of the ports at each face of an inline item on a pipe (a valve, a cleanout) and of the pipe's ports that meet them. */
const INLINE_PORT = "Inline";

/** What a port's standard property set can say: its opening (mm) and what it is designed to carry. */
interface PortFacts {
  readonly width?: number;
  readonly height?: number;
  readonly diameter?: number;
  /** CFM at a duct port, GPM at a pipe port. */
  readonly flow?: number;
  readonly voltage?: number;
  /** Electrical only: the breaker poles a load connector takes (1, 2 or 3). */
  readonly poles?: number;
}

/** Function of each conductor a cable port with this many poles connects, as `Pset_DistributionPortTypeCable` names them: a device's line terminals. */
const POLE_CONDUCTORS = ["PHASE_L1", "PHASE_L2", "PHASE_L3"] as const;

function sizeFacts(s: RunSize): PortFacts {
  return s.shape === "rect" || s.shape === "oval" ? { width: s.width, height: s.height } : { diameter: s.shape === "round" ? s.diameter : s.shape === "pipe" ? s.nominalMm : s.tradeSizeMm };
}

function push<V>(m: Map<string, V[]>, k: string, v: V): void {
  const items = m.get(k);
  if (items) items.push(v);
  else m.set(k, [v]);
}

function byId<T extends { readonly id: string }>(a: T, b: T): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** IfcLabel and IfcIdentifier (a Tag) hold up to 255 characters; the model's MARK_MAX_LENGTH is the same, so a mark is written whole. */
function str255(s: string): StepValue {
  return s === "" ? $ : str(s.length > IFC_LABEL_MAX ? s.slice(0, IFC_LABEL_MAX) : s);
}

/** Where the schema keeps a person's own words when the enumeration has no member for them. */
const USER_DEFINED_ATTRIBUTE: Readonly<Record<StatedEnumAttribute, string>> = { OperationType: "UserDefinedOperationType", PartitioningType: "UserDefinedPartitioningType" };

/**
 * A stored door operation or window partitioning as the schema takes it: the
 * enumeration's own member when it has one (in any casing), else USERDEFINED
 * with the stored words beside it. Null when nothing is stated (blank, or not
 * text). Nothing a model stores here can stop the export.
 */
function statedEnum(attribute: StatedEnumAttribute, raw: unknown): Readonly<Record<string, StepValue>> | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const stated = raw.trim();
  const member = stated.toUpperCase();
  if (statedEnumMembers(attribute).has(member)) return { [attribute]: en(member) };
  return { [attribute]: en("USERDEFINED"), [USER_DEFINED_ATTRIBUTE[attribute]]: str255(stated) };
}

function stringField(el: BimElement, key: string): string | null {
  const v: unknown = Reflect.get(el, key);
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

function zoneHomeOf(v: unknown): IfcZoneHome | null {
  if (typeof v !== "object" || v === null) return null;
  const entity: unknown = Reflect.get(v, "entity");
  if (entity !== "IfcZone" && entity !== "IfcSpatialZone") return null;
  const pt: unknown = Reflect.get(v, "predefinedType");
  const ot: unknown = Reflect.get(v, "objectType");
  return { entity, ...(typeof pt === "string" ? { predefinedType: pt } : {}), ...(typeof ot === "string" ? { objectType: ot } : {}) };
}

function finite(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function numberField(el: BimElement, key: string): number | null {
  const v: unknown = Reflect.get(el, key);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** The element type a record names in its own `typeId`. Read from the record, not by kind: a ceiling names a type too, and it is not an element-core kind. */
function namedElementType(els: ModelState["elements"], el: BimElement): Extract<BimElement, { kind: "element_type" }> | null {
  const typeId = stringField(el, "typeId");
  const type = typeId ? els[typeId] : undefined;
  return type?.kind === "element_type" ? type : null;
}

/** The GlobalId an element was imported with (`provenance.ifcGlobalId`; levels: their storey's). */
function importedGlobalId(el: BimElement): string | null {
  const prov: unknown = Reflect.get(el, "provenance");
  const fromProv: unknown = typeof prov === "object" && prov !== null ? Reflect.get(prov, "ifcGlobalId") : undefined;
  if (isIfcGuid(fromProv)) return fromProv;
  if (el.kind === "level" && isIfcGuid(el.source?.storeyId)) return el.source.storeyId;
  return null;
}

/** What a record is called in a message: its kind in words and, when it has one, its mark, name, label or number. */
function recordWords(el: { readonly kind: string }): string {
  const entry: unknown = Reflect.get(el, "entry");
  const named: object = typeof entry === "object" && entry !== null ? entry : el;
  const type: unknown = named === el ? el.kind : Reflect.get(named, "type");
  const kind = typeof type === "string" && type !== "" ? type.replace(/_/g, " ") : "record";
  for (const key of ["mark", "name", "label", "number"]) {
    const v: unknown = Reflect.get(named, key);
    if (typeof v === "string" && v.trim() !== "") return `${kind} "${v.trim().slice(0, 80)}"`;
  }
  return kind;
}

/** Stored fields (three deep, the first three found) that hold no value or a number that isn't one: where to look first. */
function suspectFields(el: object): string[] {
  const found: string[] = [];
  const walk = (v: object, at: string, depth: number): void => {
    for (const [k, x] of Object.entries(v)) {
      if (found.length >= 3) return;
      const path = at ? `${at}.${k}` : k;
      if (x === null || x === undefined || (typeof x === "number" && !Number.isFinite(x))) found.push(path);
      else if (typeof x === "object" && depth < 2) walk(x, path, depth + 1);
    }
  };
  walk(el, "", 0);
  return found;
}

/** Why a record's writer failed, in plain words: its own reason, else what kind of value was missing, with the stored fields to look at first. */
function whyNotWritten(el: object, err: unknown): string {
  const suspects = suspectFields(el);
  const look = suspects.length > 0 ? ` (look first at ${suspects.map((f) => `"${f}"`).join(", ")}: no value, or not a number)` : "";
  if (err instanceof StepValueError) return `${err.wanted === "text" ? "a text it needs (a name, number or mark) is missing or is not text" : err.wanted === "enum" ? "a choice it stores is not one IFC has a word for" : "a number it needs is missing or is not a number"}${look}`;
  if (err instanceof TypeError || err instanceof RangeError) return `part of its stored record is missing or is not what the exporter expects there${look}`;
  return `the exporter could not write it (${err instanceof Error ? err.message : String(err)})`;
}

class Guids {
  private readonly used = new Set<string>();
  readonly byRecord: Record<string, string> = {};
  /** While one record is being written (`begin` to `keep` or `undo`): what it claimed, so a failed record gives it all back. */
  private readonly claimed: string[] = [];
  private readonly recorded: string[] = [];
  private open = false;
  constructor(
    readonly ns: string,
    private readonly warn: (s: string) => void,
  ) {}

  begin(): void {
    this.claimed.length = 0;
    this.recorded.length = 0;
    this.open = true;
  }

  keep(): void {
    this.open = false;
  }

  undo(): void {
    for (const guid of this.claimed) this.used.delete(guid);
    for (const id of this.recorded) delete this.byRecord[id];
    this.open = false;
  }

  private claim(guid: string, what: string): string {
    if (this.used.has(guid)) throw new Error(`IFC export made the GlobalId ${guid} twice (${what})`);
    this.used.add(guid);
    if (this.open) this.claimed.push(guid);
    return guid;
  }

  derived(name: string): string {
    return this.claim(derivedIfcGuid(this.ns, name), name);
  }

  rel(type: string, ends: readonly string[]): string {
    return this.claim(relationshipIfcGuid(this.ns, type, ends), `${type} ${ends.join(",")}`);
  }

  /** Imported id, else the UUID id compressed, else derived from the id. */
  record(el: BimElement): string {
    const imported = importedGlobalId(el);
    let guid: string;
    if (imported && !this.used.has(imported)) guid = this.claim(imported, el.id);
    else {
      if (imported) this.warn(`${el.id} was imported with GlobalId ${imported}, which another record already has; it gets a new one`);
      const compressed = isUuid(el.id) ? uuidToIfcGuid(el.id) : null;
      guid = compressed && !this.used.has(compressed) ? this.claim(compressed, el.id) : this.derived(`element:${el.id}`);
    }
    this.byRecord[el.id] = guid;
    if (this.open) this.recorded.push(el.id);
    return guid;
  }
}

type Point = { readonly x: number; readonly y: number };
type Edge = { readonly start: Point; readonly end: Point };

/** A point's two numbers off a stored record, or null. */
function pointOf(v: unknown): Point | null {
  if (typeof v !== "object" || v === null) return null;
  const x: unknown = Reflect.get(v, "x");
  const y: unknown = Reflect.get(v, "y");
  return typeof x === "number" && typeof y === "number" ? { x, y } : null;
}

/**
 * The direction the stretches of one element are put in order along: the element's own line when it has one, since
 * its stretches all lie along it; else whichever of east-west and south-north their middles spread further on. It
 * points east for a line nearer east-west and north otherwise, whichever way the line was drawn.
 */
function stretchAxis(line: Edge | null, middles: readonly Point[]): Point {
  const dx = line ? line.end.x - line.start.x : NaN;
  const dy = line ? line.end.y - line.start.y : NaN;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) {
    const xs = middles.map((m) => m.x);
    const ys = middles.map((m) => m.y);
    return Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys) ? { x: 1, y: 0 } : { x: 0, y: 1 };
  }
  const back = Math.abs(dx) >= Math.abs(dy) ? dx < 0 : dy < 0;
  return back ? { x: -dx, y: -dy } : { x: dx, y: dy };
}

/**
 * A room can meet one element on several separate edges: a closet recessed into one side leaves two stretches of the
 * same wall. For each edge (given in outline order, by the element that bounds it), its place among the edges of that
 * element, 0 first.
 *
 * Each stretch gets numbers of its own and the stretches are sorted by them, so the order is the same whatever order
 * they are given in: how far its middle is along the element's line (`stretchAxis`: west to east, or south to north),
 * then how far across it (south to north, or west to east), then which way it runs. Nothing is compared "near enough": the exact numbers tell two
 * stretches apart. Where the edges are decides the order, not where the outline starts, so a change elsewhere in the
 * room doesn't renumber them. Outline order for an element with an edge that can't be read, and between two edges in
 * exactly the same place.
 */
export function placeAmongStretches(elementIds: readonly string[], edges: readonly (Edge | undefined)[], lineOf: (elementId: string) => Edge | null = () => null): number[] {
  const middle = (i: number): Point | null => {
    const e = edges[i];
    const x = e ? (e.start.x + e.end.x) / 2 : NaN;
    const y = e ? (e.start.y + e.end.y) / 2 : NaN;
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  };
  const byElement = new Map<string, number[]>();
  elementIds.forEach((id, i) => {
    const own = byElement.get(id);
    if (own) own.push(i);
    else byElement.set(id, [i]);
  });
  const place = elementIds.map(() => 0);
  for (const [id, own] of byElement) {
    if (own.length < 2) continue;
    const middles = own.map(middle);
    if (middles.every((m): m is Point => m !== null)) {
      const axis = stretchAxis(lineOf(id), middles);
      // Across the line: north of an east-west line is further, east of a south-north one is.
      const side = Math.abs(axis.x) >= Math.abs(axis.y) ? 1 : -1;
      const keys = new Map<number, readonly [number, number, number]>();
      own.forEach((i, n) => {
        const m = middles[n] as Point;
        const e = edges[i] as Edge;
        keys.set(i, [m.x * axis.x + m.y * axis.y, side * (m.y * axis.x - m.x * axis.y), (e.end.x - e.start.x) * axis.x + (e.end.y - e.start.y) * axis.y]);
      });
      own.sort((a, b) => {
        const p = keys.get(a) as readonly [number, number, number];
        const q = keys.get(b) as readonly [number, number, number];
        return p[0] - q[0] || p[1] - q[1] || p[2] - q[2] || a - b;
      });
    }
    own.forEach((i, n) => {
      place[i] = n;
    });
  }
  return place;
}

interface Product {
  readonly body?: StepRef | null;
  readonly ref: StepRef;
  readonly guid: string;
  /** Its own placement, for ports and children. Null when planned. */
  readonly placement: StepRef | null;
  /** The class it was counted under as missing from the registry, when it was. */
  readonly missingClass: string | null;
}

/** #61: the display-only height of a room or space with no stated ceiling height and no level above (9 ft). */
const SPACE_DISPLAY_HEIGHT_MM = 2743.2;

/** Export a model to IFC 4.3 ADD2 STEP text. Incomplete pile geometry blocks export before writing. Other recoverable defects are reported as warnings. */
export function exportIfc(opts: IfcExportOptions): IfcExportResult {
  return writeIfc(opts, IFC_SCHEMA);
}

/** Export a bounded IFC4 architecture profile, refusing unsupported native data. */
export function exportIfc4Architecture(opts: IfcExportOptions): IfcExportResult<typeof IFC4_ARCHITECTURE_SCHEMA> {
  return writeIfc(opts, IFC4_ARCHITECTURE_SCHEMA);
}

/** A rolled profile's nominal area can include fillets the corner model omits. Keep the two bases explicit, and say when the section was given with the member instead of taken from the catalogue. */
function recordCatalogue(bag: PropertyBag, profile: NonNullable<ReturnType<typeof catalogueSectionOf>>): void {
  bag.set("MutinyBIM_Placement", { kind: "text", name: "SectionSource", value: profile.stated ? "Stated" : "Catalogue" });
  if (profile.areaMm2 !== undefined) bag.set("MutinyBIM_Placement", { kind: "number", name: profile.stated ? "StatedSectionArea" : "CatalogueSectionArea", value: profile.areaMm2 / 1e6, unit: "m2" });
  const voidArea = (profile.holes ?? []).reduce((sum, hole) => sum + sectionProperties(hole).areaMm2, 0);
  bag.set("MutinyBIM_Placement", { kind: "number", name: "DrawnSectionArea", value: (sectionProperties(profile.outline).areaMm2 - voidArea) / 1e6, unit: "m2" });
}

function writeIfc<Schema extends typeof IFC_SCHEMA | typeof IFC4_ARCHITECTURE_SCHEMA>(opts: IfcExportOptions, schema: Schema): IfcExportResult<Schema> {
  const { model } = opts;
  const projectName = opts.project.name || "Project";
  const buildingName = [opts.project.number, opts.project.name].filter((s): s is string => !!s && s.trim() !== "").join(" ") || "Building";
  if (schema === IFC4_ARCHITECTURE_SCHEMA) assertIfc4ArchitectureSource(model, projectName, opts.project.number, buildingName);
  const registry = opts.registry ?? activeClassRegistry();
  const fields = opts.registry ?? fieldProviderRegistry();
  const services = opts.services ?? activeServiceRegistry();
  const derivedRules = new Map(activePackSet().items(DERIVED_ZONE_RULE_POINT).map((r) => [r.id, r]));
  // A zone purpose row may state its IFC home (`ifc`, read tolerantly: the purpose point's v1 shape has no such field yet).
  const purposeHomes = new Map<string, IfcZoneHome>();
  for (const p of activePackSet().items(ZONE_PURPOSE_POINT)) {
    const home = zoneHomeOf(Reflect.get(p, "ifc"));
    if (home) purposeHomes.set(p.id, home);
  }
  const parameterRegistry = withPackParameters(registry);
  const homes = new ParameterHomes([...(opts.parameterHomes ?? []), ...registryParameterHomes(parameterRegistry), ...baselineParameterHomes()]);
  const parameterUnits = new Map<string, string>();
  for (const cls of parameterRegistry.listClasses({ includeAbstract: true })) {
    for (const field of parameterRegistry.fieldsFor(cls.id)) {
      if (!field.storedUnit) continue;
      for (const key of [field.key ?? field.path, field.path, ...(field.aliases ?? [])]) {
        if (!parameterUnits.has(key)) parameterUnits.set(key, field.storedUnit);
      }
    }
  }
  const warnings: string[] = [];
  const missingProxyClasses = new Map<string, number>();
  const warn = (s: string) => warnings.push(s);
  /**
   * The width axis a body is swept with, found by walking what the record joins. A neighbour a store holds in a shape
   * no command would write can make that walk throw: the record itself is sound, so its body is still written, turned
   * the way a body with nothing to go by is, and the report says so once. The neighbour is left to its own writer.
   */
  const widthUnknown = new Set<string>();
  const widthAxisOf = (elementId: string, find: () => Vec3 | undefined): Vec3 | undefined => {
    try {
      return find();
    } catch (err) {
      console.error("[bim-ifc] a run's width axis did not resolve; its body is written without one", { elementId, err });
      if (!widthUnknown.has(elementId)) warn(`${elementId}: something it joins could not be read, so which way its width lies is not known and its body may be a quarter turn off. Fix or draw again what it joins, then export again.`);
      widthUnknown.add(elementId);
      return undefined;
    }
  };
  const ns = projectNamespace(opts.project.id);
  const guids = new Guids(ns, warn);
  const g = new StepGraph();
  const units = new UnitSet();
  const index = buildClassIndex(registry, model);
  // Resolve required dimensions before the per-product writer can downgrade an error to a warning.
  const pileLengths = new Map<string, number>();
  for (const el of Object.values(model.elements).sort(byId)) {
    if (el.kind === "component" && (el.category === "pile" || el.classId === "struct.pile")) {
      const field = fields.field("struct.pile", "pile_length") ?? (opts.registry && fieldProviderRegistry().field("struct.pile", "pile_length"));
      // Standalone IFC can still export a stored instance or type value without the Structural pack.
      const length = field?.read
        ? field.kind === "length" && field.unit === "mm" ? field.read(el, { elements: model.elements }) : null
        : elementTypeValue(model.elements, el, "struct.pile_length_mm");
      if (finite(length) <= 0) throw new Error(`IFC export blocked for ${el.id}. Set a positive pile length in millimetres on the pile or its type.`);
      if (finite(el.size.x) <= 0) throw new Error(`IFC export blocked for ${el.id}. Set a positive pile diameter.`);
      pileLengths.set(el.id, finite(length));
    }
    const definition: unknown = el.kind === "part_type" ? el.definition : undefined;
    if (el.kind === "part_type" && (typeof definition !== "object" || definition === null)) {
      warn(`${el.id}: this part type has no definition stored, so parts of this type can't be written. Load the part type again, then export again.`);
    }
  }
  const org = organizationOf(model);
  const lastPhase = Math.max(0, org.phases.length - 1);

  const elements: BimElement[] = Object.values(model.elements).sort(byId);
  const els = model.elements;
  const skipped: Record<string, number> = {};
  const byEntity: Record<string, number> = {};
  const counts = { storeys: 0, spaces: 0, zones: 0, systems: 0, circuits: 0, elements: 0, planned: 0, ports: 0, types: 0, assemblies: 0, propertySets: 0, quantitySets: 0 };

  // ---------------------------------------------------------------- one record at a time
  // A store can hold a record no command would write (an older file, a script, a peer on another release). Each
  // record's writer runs under `guarded`: when it throws, that record is left out and named in the report, and every
  // other record is still written.
  let guarding = false;
  let dropped = false;
  /** Records whose own writer failed: later passes (relationships, ports) skip them instead of reporting them again. */
  const leftOut = new Set<string>();
  const tallied: string[] = [];
  const tally = (entity: string) => {
    byEntity[entity] = (byEntity[entity] ?? 0) + 1;
    if (guarding) tallied.push(entity);
  };
  /**
   * Runs one record's writer, all or nothing. On a throw: the entities it had added are dropped from the graph (their
   * handles are never given out again), its GlobalIds, counts and warnings are taken back, the failure is logged and
   * the report says which record and why. False then; the caller takes back whatever the writer had put in a list of
   * its own. `what` reads after the record's name: "is" for the record itself, "has its ports" for a part of it.
   */
  const guarded = <T extends { readonly id: string; readonly kind: string }>(el: T, write: (el: T) => void, what = "is"): boolean => {
    const from = g.size;
    const warned = warnings.length;
    const before = { ...counts };
    tallied.length = 0;
    guarding = true;
    guids.begin();
    try {
      write(el);
      guids.keep();
      guarding = false;
      return true;
    } catch (err) {
      guarding = false;
      console.error(`[bim-ifc] a record's writer threw; the record ${what} left out of the file`, { elementId: el.id, kind: el.kind, err });
      g.dropFrom(from);
      geo.dropFrom(from);
      guids.undo();
      warnings.length = warned;
      Object.assign(counts, before);
      for (const entity of tallied) {
        const n = (byEntity[entity] ?? 0) - 1;
        if (n > 0) byEntity[entity] = n;
        else delete byEntity[entity];
      }
      dropped = true;
      if (what === "is") leftOut.add(el.id);
      warn(`${el.id}: this ${recordWords(el)} ${what} left out of the file because ${whyNotWritten(el, err)}. Fix it in the model or draw it again, then export again.`);
      return false;
    }
  };

  // ---------------------------------------------------------------- project, contexts, site
  const projectHandle = g.reserve();
  const projectGuid = isUuid(opts.project.id) ? uuidToIfcGuid(opts.project.id) : guids.derived("project");
  const world = g.add("IFCAXIS2PLACEMENT3D", [g.add("IFCCARTESIANPOINT", [list([real(0), real(0), real(0)])]), $, $]);
  const site = siteOf(model);
  const statedNorth = trueNorthInPlan(site);
  const northKnown = Number.isFinite(statedNorth.x) && Number.isFinite(statedNorth.y);
  const north = northKnown ? statedNorth : { x: 0, y: 1 };
  const context = g.add("IFCGEOMETRICREPRESENTATIONCONTEXT", [$, str("Model"), { int: 3 }, real(1e-5), world, g.add("IFCDIRECTION", [list([real(north.x), real(north.y)])])]);
  const bodyContext = g.add("IFCGEOMETRICREPRESENTATIONSUBCONTEXT", [str("Body"), str("Model"), { derived: true }, { derived: true }, { derived: true }, { derived: true }, context, $, en("MODEL_VIEW"), $]);
  const geo = new GeometryWriter(g, bodyContext);
  const siteRecord = els["site"];
  if (siteRecord?.kind === "site") {
    if (!northKnown) warn(`${siteRecord.id}: the site's true north is not a number, so the file is written with plan north as true north. Set true north again, then export again.`);
    guarded(
      siteRecord,
      () => {
        const mc = siteMapConversion(site);
        const metre = g.add("IFCSIUNIT", [{ derived: true }, en("LENGTHUNIT"), $, en("METRE")]);
        const crs = g.add("IFCPROJECTEDCRS", [str("MutinyBIM shared site"), str("The project's shared coordinates (survey point and true north as set in MutinyBIM)"), $, $, $, $, metre]);
        // Eastings and northings are in the CRS unit (metres); Scale takes the file's millimetres to metres.
        g.add("IFCMAPCONVERSION", [context, crs, real(mc.eastings), real(mc.northings), real(mc.orthogonalHeight), real(mc.xAxisAbscissa), real(mc.xAxisOrdinate), real(0.001)]);
      },
      "has its shared coordinates",
    );
  }

  const siteGuid = els["site"] ? guids.record(els["site"]) : guids.derived("site");
  const sitePlacement = geo.placement(null, geo.axis({ x: 0, y: 0, z: 0 }));
  const siteRef = g.add("IFCSITE", [str(siteGuid), $, str("Site"), $, $, sitePlacement, $, $, en("ELEMENT"), $, $, $, $, $]);
  const buildingGuid = guids.derived("building");
  const buildingPlacement = geo.placement(sitePlacement, geo.axis({ x: 0, y: 0, z: 0 }));
  const buildingRef = g.add("IFCBUILDING", [str(buildingGuid), $, str255(buildingName), $, $, buildingPlacement, $, $, en("ELEMENT"), $, $, $]);
  const aggregate = (relating: StepRef, relatingGuid: string, related: readonly StepRef[]) => {
    if (related.length === 0) return;
    g.add("IFCRELAGGREGATES", [str(guids.rel("IfcRelAggregates", [relatingGuid])), $, $, $, relating, list(related)]);
  };
  aggregate(projectHandle, projectGuid, [siteRef]);
  aggregate(siteRef, siteGuid, [buildingRef]);

  // ---------------------------------------------------------------- storeys
  const levels = elements.filter((e): e is Level => e.kind === "level").sort((a, b) => a.elevationMm - b.elevationMm || byId(a, b));
  const storeys = new Map<string, { readonly ref: StepRef; readonly guid: string; readonly placement: StepRef }>();
  const levelElevations = new Map<string, number>();
  const levelByName = new Map<string, string>();
  const allLevelByName = new Map<string, string>();
  const writeStorey = (lv: Level): void => {
    const guid = guids.record(lv);
    const placement = geo.placement(buildingPlacement, geo.axis({ x: 0, y: 0, z: lv.elevationMm }));
    const ref = g.add("IFCBUILDINGSTOREY", [str(guid), $, str255(lv.name), $, $, placement, $, $, en("ELEMENT"), real(lv.elevationMm)]);
    storeys.set(lv.id, { ref, guid, placement });
    if (!levelByName.has(lv.name)) levelByName.set(lv.name, lv.id);
    counts.storeys++;
  };
  // What stood on a level that is left out is written in the building instead,
  // keeping its floor elevation whenever that level still had a finite elevationMm.
  for (const lv of levels) {
    if (typeof lv.elevationMm === "number" && Number.isFinite(lv.elevationMm)) levelElevations.set(lv.id, lv.elevationMm);
    if (typeof lv.name === "string" && !allLevelByName.has(lv.name)) allLevelByName.set(lv.name, lv.id);
    guarded(lv, writeStorey);
  }
  aggregate(buildingRef, buildingGuid, levels.map((l) => storeys.get(l.id)?.ref).filter((r): r is StepRef => !!r));

  const levelOf = (el: BimElement): string | null => {
    if (el.kind === "part" && el.planned) return el.planned.levelHint && storeys.has(el.planned.levelHint) ? el.planned.levelHint : null;
    const direct = stringField(el, "levelId");
    if (direct && storeys.has(direct)) return direct;
    const named = el.partition?.level;
    if (named) return storeys.has(named) ? named : (levelByName.get(named) ?? null);
    return null;
  };
  const placementLevelOf = (el: BimElement): string | null => {
    const hasFrame = (id: string) => storeys.has(id) || levelElevations.has(id);
    if (el.kind === "part" && el.planned) return el.planned.levelHint && hasFrame(el.planned.levelHint) ? el.planned.levelHint : null;
    const direct = stringField(el, "levelId");
    if (direct && hasFrame(direct)) return direct;
    const named = el.partition?.level;
    if (named) {
      if (hasFrame(named)) return named;
      const byName = levelByName.get(named) ?? allLevelByName.get(named);
      return byName && hasFrame(byName) ? byName : null;
    }
    return null;
  };
  const frameOf = (levelId: string | null): StepRef => {
    if (!levelId) return buildingPlacement;
    const storey = storeys.get(levelId);
    if (storey) return storey.placement;
    const elevation = levelElevations.get(levelId);
    return elevation !== undefined ? geo.placement(buildingPlacement, geo.axis({ x: 0, y: 0, z: elevation })) : buildingPlacement;
  };

  const pocketKey = "architecture.door_pocket";
  const activePocket = (el: BimElement) => homes.activeFlag(pocketKey, key => elementTypeValue(els, el, key));
  const parameterValues = (bag: PropertyBag, values: Readonly<Record<string, ParamValue>>, fallbackSet?: string, entity?: string) => {
    for (const [key, value] of Object.entries(values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      const input: PropertyInput = typeof value === "number" ? { kind: "number", name: key, value, unit: parameterUnits.get(key) } : typeof value === "boolean" ? { kind: "bool", name: key, value } : { kind: "text", name: key, value };
      const home = homes.find([key]);
      const glazingKind = home && "pset" in home && home.pset === GLAZING_PSET ? GLAZING_AUXILIARY.get(home.property) : undefined;
      if (home && "pset" in home && glazingKind) {
        const name = home.property;
        const authored: PropertyInput | null = !glazingEntity(entity) ? null
          : glazingKind === "count" && glassLayerCount(value) ? { kind: "number", name, value, measure: "IFCCOUNTMEASURE" }
          : glazingKind === "length" && positiveGlassLength(value) && input.kind === "number" && input.unit && isUnitCode(input.unit) && unitAllowed("length", input.unit)
            ? { ...input, name, measure: "IFCPOSITIVELENGTHMEASURE" }
          : glazingKind === "text" && glassLabel(value) ? { kind: "text", name, value }
          : glazingKind === "boolean" && typeof value === "boolean" ? { kind: "bool", name, value } : null;
        if (authored) bag.set(GLAZING_PSET, authored);
        else bag.put(null, input, fallbackSet);
      } else if (home && "pset" in home && home.pset === OPENING_GLAZING_AREA_HOME && home.property === OPENING_GLAZING_AREA) {
        const set = openingThermalPset(entity);
        const ratio = opticalFraction(value);
        if (set && ratio !== null && ratio > 0) bag.set(set, { kind: "number", name: OPENING_GLAZING_AREA, value: ratio, measure: "IFCPOSITIVERATIOMEASURE" });
        else bag.put(null, input, fallbackSet);
      } else if (home && "pset" in home && ((home.pset === ENVELOPE_THERMAL_PSET && home.property === THERMAL_TRANSMITTANCE)
        || (home.pset === GLAZING_PSET && SEASONAL_U_PROPERTIES.has(home.property)))) {
        const openingPset = openingThermalPset(entity);
        const set = openingPset ? home.pset === GLAZING_PSET ? GLAZING_PSET : openingPset : undefined;
        const si = input.kind === "number" && input.unit && isUnitCode(input.unit) && unitAllowed("thermal_transmittance", input.unit)
          ? toSI(input.value, input.unit) : NaN;
        if (set && Number.isFinite(si) && si > 0) {
          bag.set(set, { kind: "number", name: home.property, value: si, unit: "W/m2.K" });
        } else {
          // Preserve the unrelated historic envelope exchange and never publish an invalid opening rating as standard.
          const fallback = !openingPset && home.pset === ENVELOPE_THERMAL_PSET ? home : null;
          bag.put(fallback, input.kind === "number" ? { ...input, unit: undefined } : input, fallbackSet);
        }
      } else if (home && "pset" in home && home.pset === GLAZING_PSET && OPTICAL_PROPERTIES.has(home.property)) {
        const ratio = glazingEntity(entity) ? opticalFraction(value) : null;
        if (ratio === null) bag.put(null, input, fallbackSet);
        else bag.set(GLAZING_PSET, { kind: "number", name: home.property, value: ratio, measure: "IFCNORMALISEDRATIOMEASURE" });
      } else if (home && "pset" in home && home.pset === LEGACY_GLAZING_PSET && home.property === SHGC_PROPERTY && glazingEntity(entity)) {
        if (typeof value === "string" && value.trim() === "") continue;
        const ratio = shgcFraction(value);
        if (ratio === null) {
          // Keep the author's value with the native metadata, without publishing it as a valid glazing property.
          bag.put(null, input, fallbackSet);
        } else {
          bag.set(GLAZING_PSET, { kind: "number", name: SHGC_PROPERTY, value: ratio, measure: "IFCNORMALISEDRATIOMEASURE" });
        }
      } else {
        bag.put(home, input, fallbackSet);
      }
    }
  };

  /** Quantity sets imported elements kept from their files and that weren't written, the elements having been edited since. */
  let staleQuantitySets = 0;
  /** Sizes (lengths, areas, volumes) kept in property sets of elements edited since they were imported, left out: by element. */
  const staleSizes: { readonly id: string; readonly names: readonly string[] }[] = [];
  /** Sets kept from imported files that a profile with no room for them left out. */
  let keptSetsOutOfProfile = 0;
  // Properties attach after the object exists; collected here and written per object.
  const attachSets = (objectRef: StepRef, objectGuid: string, key: string, bag: PropertyBag, entity?: string) => {
    const element = els[key];
    // An imported element's credit travels with its geometry, even when a
    // consumer has no knowledge of the originating add-on or source format.
    if (element && "sourceNotice" in element && typeof element.sourceNotice === "string" && element.sourceNotice.trim()) {
      bag.set("MutinyBIM_Source", { kind: "text", name: "Notice", value: element.sourceNotice });
    }
    // Parts and load points have their own value schemas and exporters.
    if (element && element.kind !== "part" && element.kind !== "load_point") {
      const values = "values" in element ? element.values : undefined;
      // An unmarked pile can inherit its entire length from the type.
      const length = pileLengths.get(element.id);
      if (length !== undefined) parameterValues(bag, { ...values, "struct.pile_length_mm": length }, undefined, entity);
      else if (element.kind === "opening" && element.openingType === "door" && elementTypeValue(els, element, pocketKey) !== undefined) {
        // An occurrence can override the operation on a type that still declares a pocket.
        parameterValues(bag, { ...values, [pocketKey]: activePocket(element) }, undefined, entity);
      } else if (values) parameterValues(bag, values, undefined, entity);
    }
    // An explicit host side overrides handing and swing. It has no registered IFC
    // home of its own, so preserve the divided leaf's face via the native swing field.
    if (element?.kind === "opening" && element.openingType === "door"
      && elementTypeValue(els, element, "architecture.glazed_leaf") === true
      && elementTypeValue(els, element, "architecture.glazing_dividers") !== undefined) {
      const side = elementTypeValue(els, element, "host.side");
      if (side === 1 || side === -1) parameterValues(bag, { "architecture.door_swing": side === 1 ? "INWARD" : "OUTWARD" });
    }
    // The sets the file gave an imported element, where the model writes no value of the same set and name. Its
    // quantity sets, and the sizes in its property sets, only while it is as it landed with the same openings in it:
    // after an edit they describe a shape it no longer has. The IFC4 architecture profile writes the model's own
    // fields only, so it leaves them all out.
    const kept = element ? keptSetsOf(element, els) : [];
    if (element && kept.length > 0 && schema === IFC4_ARCHITECTURE_SCHEMA) keptSetsOutOfProfile += kept.length;
    else if (element && kept.length > 0) {
      const current = keptSetsCurrent(element, els);
      const sizes: string[] = [];
      for (const set of kept) {
        if (current) bag.keep(set);
        else if (set.kind === "quantities") staleQuantitySets += 1;
        else {
          const left = keptSetWithoutSizes(set, sizes);
          if (left) bag.keep(left);
        }
      }
      if (sizes.length > 0) staleSizes.push({ id: element.id, names: sizes });
    }
    if (bag.empty) return [];
    const written = writeSets(g, units, bag, (name) => guids.derived(`set:${key}:${name}`));
    for (const w of written) {
      const setGuid = derivedIfcGuid(ns, `set:${key}:${w.key}`);
      g.add("IFCRELDEFINESBYPROPERTIES", [str(guids.rel("IfcRelDefinesByProperties", [objectGuid, setGuid])), $, $, $, list([objectRef]), w.ref]);
    }
    counts.propertySets += bag.propertySetCount;
    counts.quantitySets += bag.quantitySetCount;
    return written;
  };
  const organizationSets = (bag: PropertyBag, el: BimElement) => {
    const props = ifcOrganizationProperties(model, el);
    if (!props) return;
    for (const [name, value] of Object.entries(props.propertySet.properties)) bag.set(props.propertySet.name, { kind: "text", name, value });
    const status = phaseStatusAt(org, el, lastPhase);
    const word = PHASE_STATUS[status];
    if (word) bag.set(props.propertySet.name, { kind: "text", name: "Status", value: word });
  };

  // ---------------------------------------------------------------- spaces and rooms
  const spaceRefs = new Map<string, { readonly ref: StepRef; readonly guid: string; readonly levelId: string | null }>();
  const storeyChildren = new Map<string | null, StepRef[]>();
  const pushChild = (levelId: string | null, ref: StepRef) => {
    const list0 = storeyChildren.get(levelId) ?? [];
    list0.push(ref);
    storeyChildren.set(levelId, list0);
  };
  const roomsInSpaces = new Map<string, string>();
  const spaces = elements.filter((e): e is Space => e.kind === "space");
  /**
   * #61: the height a room's or space's body is swept to. Its stated ceiling height first, then the gap to the next
   * higher level, then 9 ft (2743.2 mm) for display geometry only. Every fallback is named in the report, so an
   * assumed height is never read as a modelled one.
   */
  // Only building storeys bound a room: a ceiling or other datum level (buildingStory: false) isn't the floor above.
  const storyIds = new Set(levels.filter((lv) => lv.buildingStory !== false).map((lv) => lv.id));
  const levelsUp = [...levelElevations.entries()].filter(([id]) => storyIds.has(id as Level["id"])).sort((a, b) => a[1] - b[1]);
  const assumedHeight: string[] = [];
  const bodyHeight = (stated: unknown, levelId: string | null, id: string): { readonly mm: number; readonly source: string } => {
    if (typeof stated === "number" && Number.isFinite(stated) && stated > 0) return { mm: stated, source: "Stated ceiling height" };
    const floor = levelId !== null ? levelElevations.get(levelId) : undefined;
    const above = floor === undefined ? undefined : levelsUp.find(([, z]) => z > floor + 1);
    if (floor !== undefined && above) return { mm: above[1] - floor, source: "Level to level" };
    assumedHeight.push(id);
    return { mm: SPACE_DISPLAY_HEIGHT_MM, source: "Assumed 9 ft, display only" };
  };
  /** The rooms a space says it is made of; none when its bounds can't be read (its own writer then says so). */
  const roomIdsOf = (sp: Space): readonly string[] => {
    const bounds: unknown = sp.bounds;
    const ids: unknown = typeof bounds === "object" && bounds !== null && Reflect.get(bounds, "kind") === "rooms" ? Reflect.get(bounds, "roomIds") : null;
    return Array.isArray(ids) ? ids.filter((r): r is string => typeof r === "string") : [];
  };
  const knownLevel = (levelId: string | null | undefined): string | null => (levelId && (storeys.has(levelId) || levelElevations.has(levelId)) ? levelId : null);
  const roomAreaLevel = (room: BimElement | undefined): string | null => knownLevel(room?.kind === "room" ? roomFloorPlacement(room)?.levelId : null);
  // A stale parent space must not derive its body from a room explicitly moved to another storey. Only two known levels
  // that differ say so: a space with no level of its own, or on the same left-out storey as its room, keeps the room.
  const roomFitsSpaceLevel = (id: string, sp: Space): boolean => {
    const areaLevel = roomAreaLevel(els[id]);
    const spaceLevel = knownLevel(sp.levelId);
    return areaLevel === null || spaceLevel === null || areaLevel === spaceLevel;
  };
  for (const sp of spaces) for (const r of roomIdsOf(sp)) {
    if (roomFitsSpaceLevel(r, sp) && !roomsInSpaces.has(r)) roomsInSpaces.set(r, sp.id);
  }
  const writeRoom = (room: Extract<BimElement, { readonly kind: "room" }>): void => {
    const guid = guids.record(room);
    const areaLevel = roomAreaLevel(room);
    const frameLevel = areaLevel ?? placementLevelOf(room);
    const levelId = areaLevel === null ? levelOf(room) : (storeys.has(areaLevel) ? areaLevel : null);
    const placement = geo.placement(frameOf(frameLevel), geo.axis({ x: 0, y: 0, z: 0 }));
    const cls = resolveIfcClass(registry, index, room);
    const pt = cls.entity === "IfcSpace" && cls.predefinedType && predefinedTypes("IfcSpace").has(cls.predefinedType) ? cls.predefinedType : "INTERNAL";
    // Its own height and floor offset when it states them (a room brought in from a file does), else a fallback it names.
    const own = roomBody(room);
    const height = own.heightMm !== null ? { mm: own.heightMm, source: "Room height" } : bodyHeight(undefined, frameLevel, room.id);
    // Shafts and other holes in an area-placed room stay open, so the body matches its net area.
    const holes = roomFloorPlacement(room)?.holes;
    const body = Array.isArray(room.outline) && room.outline.length >= 3 ? geo.prism(room.outline, own.floorOffsetMm, height.mm, Array.isArray(holes) ? holes : []) : null;
    const ref = g.add("IFCSPACE", [str(guid), $, str255(room.number), $, $, placement, body ?? $, str255(room.name), en("ELEMENT"), en(pt), $]);
    spaceRefs.set(room.id, { ref, guid, levelId });
    counts.spaces++;
    const bag = new PropertyBag();
    bag.set("Pset_SpaceCommon", { kind: "text", name: "Reference", value: room.number });
    const area = Number.isFinite(room.areaSqM) && room.areaSqM > 0 ? room.areaSqM : null;
    if (area !== null) bag.quantity("Qto_SpaceBaseQuantities", { kind: "number", name: "NetFloorArea", value: area, unit: "m2" });
    if (body && own.heightMm !== null) bag.quantity("Qto_SpaceBaseQuantities", { kind: "number", name: "Height", value: own.heightMm, unit: "mm" });
    bag.set("MutinyBIM_Space", { kind: "text", name: "Source", value: "Architect's room" });
    if (body) bag.set("MutinyBIM_Space", { kind: "text", name: "BodyHeightSource", value: height.source });
    attachSets(ref, guid, room.id, bag);
    if (!roomsInSpaces.has(room.id)) pushChild(levelId, ref);
  };
  for (const room of elements) if (room.kind === "room" && !guarded(room, writeRoom)) spaceRefs.delete(room.id);
  const writeSpace = (sp: Space): void => {
    const guid = guids.record(sp);
    // Its rooms on its own storey supply its floor geometry and quantities, also one that is grouped under another space.
    const bounds = sp.bounds;
    const forGeometry = bounds.kind === "rooms"
      ? { ...sp, bounds: { ...bounds, roomIds: bounds.roomIds.filter((id) => roomFitsSpaceLevel(id, sp)) } }
      : sp;
    const outlines = spaceOutlines(els, forGeometry);
    // A space following one room inherits its floor, including shafts. A missing
    // space level must not move an upstairs room's derived body to building zero.
    const room = bounds.kind === "rooms" && outlines.length === 1 ? roomsOfSpace(els, forGeometry)[0] : undefined;
    const frameLevel = knownLevel(sp.levelId) ?? (room ? roomAreaLevel(room) ?? placementLevelOf(room) : null);
    const levelId = frameLevel && storeys.has(frameLevel) ? frameLevel : null;
    const placement = geo.placement(frameOf(frameLevel), geo.axis({ x: 0, y: 0, z: 0 }));
    const floor = room ? roomBody(room) : undefined;
    const holes = room ? roomFloorPlacement(room)?.holes : undefined;
    const height = sp.ceilingHeightMm ?? null;
    const swept = outlines.length === 1 && outlines[0]
      ? height === null && floor?.heightMm != null
        ? { mm: floor.heightMm, source: "Room height" }
        : bodyHeight(height, frameLevel, sp.id)
      : null;
    const body = swept && outlines[0] ? geo.prism(outlines[0], floor?.floorOffsetMm ?? 0, swept.mm, Array.isArray(holes) ? holes : []) : null;
    const ref = g.add("IFCSPACE", [str(guid), $, str255(sp.number), $, $, placement, body ?? $, str255(sp.name), en("ELEMENT"), en("SPACE"), $]);
    spaceRefs.set(sp.id, { ref, guid, levelId });
    counts.spaces++;
    const rooms = forGeometry.bounds.kind === "rooms" ? forGeometry.bounds.roomIds.filter((r) => roomsInSpaces.get(r) === sp.id).map((r) => spaceRefs.get(r)?.ref).filter((r): r is StepRef => !!r) : [];
    aggregate(ref, guid, rooms);
    const bag = new PropertyBag();
    bag.set("Pset_SpaceCommon", { kind: "text", name: "Reference", value: sp.number });
    const area = spaceAreaM2(els, forGeometry);
    if (area !== null) bag.quantity("Qto_SpaceBaseQuantities", { kind: "number", name: "NetFloorArea", value: area, unit: "m2" });
    if (height) bag.quantity("Qto_SpaceBaseQuantities", { kind: "number", name: "Height", value: height, unit: "mm" });
    if (sp.occupants !== undefined) bag.set("Pset_SpaceOccupancyRequirements", { kind: "number", name: "OccupancyNumber", value: sp.occupants, unit: "ea" });
    if (sp.use?.name) bag.set("Pset_SpaceOccupancyRequirements", { kind: "text", name: "OccupancyType", value: sp.use.name });
    if (sp.use) bag.set("MutinyBIM_Space", { kind: "text", name: "Use", value: `${sp.use.libraryId}/${sp.use.useId}` });
    bag.set("MutinyBIM_Space", { kind: "text", name: "Origin", value: sp.origin.kind });
    if (body && swept) bag.set("MutinyBIM_Space", { kind: "text", name: "BodyHeightSource", value: swept.source });
    if (sp.block !== undefined) bag.set("MutinyBIM_Space", { kind: "bool", name: "BlockLoad", value: sp.block });
    attachSets(ref, guid, sp.id, bag);
    pushChild(levelId, ref);
  };
  for (const sp of spaces) {
    if (guarded(sp, writeSpace)) continue;
    spaceRefs.delete(sp.id);
    // Its rooms are still in the file: they go under their storey instead of under the space.
    for (const r of roomIdsOf(sp)) {
      if (roomsInSpaces.get(r) !== sp.id) continue;
      roomsInSpaces.delete(r);
      const room = spaceRefs.get(r);
      if (room) pushChild(room.levelId, room.ref);
    }
  }
  // Only what was written: a room or space whose writer failed and was taken back isn't in the file.
  const assumed = assumedHeight.filter((id) => spaceRefs.has(id));
  if (assumed.length > 0) {
    const shown = assumed.slice(0, 5).join(", ");
    warn(`${assumed.length} room${assumed.length === 1 ? "" : "s"} or space${assumed.length === 1 ? "" : "s"} (${shown}${assumed.length > 5 ? ", …" : ""}) had no ceiling height and no level above, so the IFC body uses an assumed 9 ft (2743.2 mm) for display only; it isn't a modelled ceiling height`);
  }


  // ---------------------------------------------------------------- building elements
  const products = new Map<string, Product>();
  const materialMembers = new Map<string, StepRef[]>();
  /** One IfcMaterial per name, shared by the plain associations and the layer sets. */
  const materialRefs = new Map<string, StepRef>();
  const materialRef = (name: string): StepRef => {
    const known = materialRefs.get(name);
    if (known) return known;
    const ref = g.add("IFCMATERIAL", [str255(name), $, $]);
    materialRefs.set(name, ref);
    return ref;
  };
  const styledMaterials = new StyledMaterialWriter(g, bodyContext, str255);
  /** The model's own material of an id, which goes out with its colour. An add-on's goes out by name, as it reads back. */
  const ownMaterial = (id: unknown): MaterialDef | null => {
    const def = typeof id === "string" ? materialIn(els, id) : null;
    return def && isProjectAssetRef(def.id) ? def : null;
  };
  const layerWriter = new MaterialLayerWriter(g, (id) => {
    const own = ownMaterial(id);
    return own ? styledMaterials.ref(own) : materialRef(materialIn(els, id)?.name ?? id);
  });
  const contained = new Map<string, { readonly structure: StepRef; readonly structureGuid: string; readonly items: StepRef[] }>();
  const contain = (structureKey: string, structure: StepRef, structureGuid: string, item: StepRef) => {
    const c = contained.get(structureKey) ?? { structure, structureGuid, items: [] };
    c.items.push(item);
    contained.set(structureKey, c);
  };
  const containIn = (levelId: string | null, spaceId: string | null, item: StepRef) => {
    const space = spaceId ? spaceRefs.get(spaceId) : undefined;
    if (space) return contain(`space:${spaceId}`, space.ref, space.guid, item);
    const storey = levelId ? storeys.get(levelId) : undefined;
    if (storey) return contain(`storey:${levelId}`, storey.ref, storey.guid, item);
    contain("building", buildingRef, buildingGuid, item);
  };

  const typeObjects = new Map<string, { readonly predefinedType: string; readonly ref: StepRef; readonly guid: string; readonly members: StepRef[] }>();
  const typicalMembers = new Map<string, { readonly levelId: string | null; readonly items: StepRef[] }>();
  const groupMembers = new Map<string, StepRef[]>();

  // `userDefined` says what a USERDEFINED type is when it has no `elementType` of its own: what its occurrences say in ObjectType.
  const writeType = (baseKey: string, entity: string, predefined: string | null, name: string, elementType: string | null, bag: PropertyBag | null, extra: Readonly<Record<string, StepValue>> = {}, userDefined: string | null = null): { ref: StepRef; guid: string; members: StepRef[] } => {
    // One model type can serve several subtypes of the same entity (e.g. pad footings and pile caps).
    const members = predefinedTypes(entity);
    const predefinedType = predefined && members.has(predefined) ? predefined : "NOTDEFINED";
    // Reserve the pre-existing footing type identity for pads, even when
    // the first (or only) occurrence in a partial export is a pile cap.
    // Type property sets and relationships derive their IDs from this key too.
    const footing = entity === "IfcFootingType";
    const first = typeObjects.get(baseKey);
    const qualify = footing ? predefinedType !== "PAD_FOOTING" : first && first.predefinedType !== predefinedType;
    const key = qualify ? `${baseKey}|${predefinedType}` : baseKey;
    const existing = qualify ? typeObjects.get(key) : first;
    if (existing) return existing;
    const guid = guids.derived(`type:${key}`);
    const sets = bag && !bag.empty ? writeSets(g, units, bag, (n) => guids.derived(`set:type:${key}:${n}`)) : [];
    if (bag) {
      counts.propertySets += bag.psets.size;
      counts.quantitySets += bag.qtos.size;
    }
    const own = ownAttributes(entity);
    const tail = own.map((a): StepValue => {
      if (a === "PredefinedType") return en(predefinedType);
      // Required on the type, so a type that states none says so.
      if (a === "OperationType" || a === "PartitioningType") return extra[a] ?? en("NOTDEFINED");
      // Required by the schema; the model doesn't say where a thing is put together.
      if (a === "AssemblyPlace") return extra[a] ?? en("NOTDEFINED");
      return extra[a] ?? $;
    });
    // The schema's rules: a type has a Name, and a USERDEFINED one says what it is in ElementType.
    const typeName = name.trim() === "" ? "Unnamed type" : name;
    const typeLabel = elementType?.trim() ? elementType : own.includes("PredefinedType") && predefinedType === "USERDEFINED" ? userDefined?.trim() || typeName : "";
    const ref = g.add(entity.toUpperCase(), [str(guid), $, str255(typeName), $, $, sets.length > 0 ? list(sets.map((s) => s.ref)) : $, $, $, str255(typeLabel), ...tail]);
    const entry = { ref, guid, predefinedType, members: [] as StepRef[] };
    typeObjects.set(key, entry);
    counts.types++;
    return entry;
  };

  const writeElement = (el: BimElement, cls: ResolvedIfcClass, name: string | null, tag: string | null, placement: StepRef | null, body: StepRef | null, extra: Readonly<Record<string, number | StepValue>> = {}): Product => {
    const guid = guids.record(el);
    const tail = ownAttributes(cls.entity).map((a): StepValue => {
      if (a === "PredefinedType") return cls.predefinedType ? en(cls.predefinedType) : $;
      const v = extra[a];
      if (typeof v === "number") return v > 0 ? real(v) : $;
      return v ?? $;
    });
    const ref = g.add(cls.entity.toUpperCase(), [str(guid), $, opt(name), $, opt(cls.objectType), placement ?? $, body ?? $, tag === null ? $ : str255(tag), ...tail]);
    tally(cls.entity);
    counts.elements++;
    let missingClass: string | null = null;
    if (cls.entity === PROXY && cls.classId === BUILDING_FALLBACK_CLASS_ID && "classId" in el && el.classId && !registry.getClass(el.classId)) {
      missingClass = el.classId;
      missingProxyClasses.set(el.classId, (missingProxyClasses.get(el.classId) ?? 0) + 1);
    }
    if (cls.note && cls.entity === PROXY) warn(`${el.id}: written as ${PROXY} (${cls.note})`);
    else if (cls.note) warn(`${el.id}: ${cls.note}`);
    const p = { ref, guid, placement, body, missingClass };
    products.set(el.id, p);
    return p;
  };

  const grids: GridLine[] = [];
  /** The hole each hosted record cuts through its host, as a box in that record's own frame; by its id. */
  const voidBoxes = new Map<string, { readonly min: Vec3; readonly max: Vec3 }>();
  /** Openings nothing fills, written as the opening element itself (its hole), by id. */
  const holeProducts = new Set<string>();

  // Remember the physical ends used for each body so its IFC ports meet the same faces.
  const segmentEnds = new Map<string, Pick<RunSegment, "start" | "end">>();
  const fittingFaces = new Map<string, ReturnType<typeof fittingBody>["faces"]>();
  const conduitEnds = (seg: RunSegment): Pick<RunSegment, "start" | "end"> => {
    try {
      return straightPiece(els, seg);
    } catch (err) {
      // A damaged fitting can make its neighbour's cutback throw. Keep the other end's takeout.
      console.error("[bim-ifc] retrying conduit ends separately", { elementId: seg.id, err });
      const resolveEnd = (end: "start" | "end") => {
        const link = seg.links[end];
        if (!link) return seg[end];
        try {
          return straightPiece(els, { ...seg, links: { [end]: link } })[end];
        } catch {
          warn(`${seg.id}: the fitting ${link.elementId} at its ${end} could not be read. The body and port use the stored endpoint. Check the fitting and export again.`);
          return seg[end];
        }
      };
      return { start: resolveEnd("start"), end: resolveEnd("end") };
    }
  };

  const partTypeOf = (part: PartInstance): PartTypeElement | null => {
    const t = els[part.typeId];
    return t?.kind === "part_type" ? t : null;
  };

  const partValues = (bag: PropertyBag, def: PartTypeElement["definition"], values: Readonly<Record<string, number | string | boolean>>, scope: "instance" | "type") => {
    const params = scope === "type" ? def.typeParams : def.instanceParams;
    for (const p of [...params].sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const v = values[p.name];
      if (v === undefined) continue;
      const q = parameterOfParamDef(p, scope);
      const home = homes.find([q.key, `param.${p.name}`]);
      const input: PropertyInput =
        typeof v === "number" ? (q.valueType === "quantity" ? { kind: "number", name: p.label, value: v, ...(q.storedUnit ? { unit: q.storedUnit } : {}) } : { kind: "number", name: p.label, value: v }) : typeof v === "boolean" ? { kind: "bool", name: p.label, value: v } : { kind: "text", name: p.label, value: v };
      // Two parameters may share a label: the second value then takes a name of its own instead of replacing the first.
      const at = bag.put(home, input, UNMAPPED_PARAMETER_SET, p.name);
      // A value under its label alone doesn't say which parameter it is of, so its key goes beside it. One in a standard home the reader maps back to this same parameter needs none.
      if (at.set === UNMAPPED_PARAMETER_SET || !isHomedPartParameter(baselinePartParameter(at.set, at.name), p)) putParameterKey(bag, at, { name: p.name, kind: p.kind, ...(p.unit !== undefined ? { unit: p.unit } : {}), label: p.label });
    }
  };

  /** The kernel draws these layers about the same centerline as the metal.
   * Decline collapsed liners rather than exporting the drawing's minimum bore. */
  const insulationMesh = (el: RunSegment | RunFitting, rings: readonly Ring[], origin: Vec3) => {
    const layer = el.insulation;
    if (!layer || !(layer.thicknessMm > 0)) return null;
    const liner = layer.kind === "liner";
    if (liner && rings.some((r) => Math.min(len3(r.a), len3(r.b)) - layer.thicknessMm < 1)) return null;
    const skin = insulationEnvelope(model, el)[0]?.rings;
    if (!skin) return null;
    return liner ? hollowTubeMesh(rings, skin, origin) : hollowTubeMesh(skin, rings, origin);
  };
  // A smooth radius bend has one continuous tube. Mitres, branches and
  // projecting wraps that fold over the throat retain the explicit warning.
  const elbowLayers = new Map<string, ReturnType<typeof insulationMesh>>();
  const elbowLayer = (el: RunFitting) => {
    if (el.fittingType !== "elbow" || !el.insulation || !el.family) return null;
    if (elbowLayers.has(el.id)) return elbowLayers.get(el.id);
    let mesh = null;
    try {
      const body = fittingBody(els, el);
      const tube = body.tubes[0];
      const turn = elbowFrame(el, els);
      const extra = el.insulation.kind === "wrap" ? el.insulation.thicknessMm : 0;
      if (turn && body.family?.geometry === "radius_elbow" && body.tubes.length === 1 && tube && !tube.faceted &&
          (body.radiusMm ?? 0) > turn.planeDim / 2 + extra) {
        mesh = insulationMesh(el, tube.rings, el.position);
      }
    } catch (err) {
      console.error("[bim-ifc] elbow insulation could not be resolved", { fittingId: el.id, err });
    }
    elbowLayers.set(el.id, mesh);
    return mesh;
  };
  // End the straight covering at each modeled elbow face so their material
  // is counted only once. The duct's stored routing nodes stay unchanged.
  const coveringBounds = (seg: RunSegment) => {
    const link = (end: "start" | "end") => {
      const port = seg.links[end];
      const other = port && els[port.elementId];
      return other?.kind === "run_fitting" && elbowLayer(other) ? port : undefined;
    };
    const start = link("start");
    const end = link("end");
    return start || end ? straightPiece(els, { ...seg, links: { ...(start ? { start } : {}), ...(end ? { end } : {}) } }) : seg;
  };
  /** Fittings whose insulation is written with no shape, for one line in the report once every record is written. */
  const shapelessInsulation = new Set<string>();
  /**
   * A run's insulation as IFC 4.3 documents a duct or pipe wrap: an `IfcCovering` `INSULATION` placed at the run and tied
   * to it by `IfcRelCoversBldgElements`, its thickness in `Qto_CoveringBaseQuantities.Width`. `body`: the hollow section
   * along the run, or null when there is none to write.
   */
  const writeInsulation = (el: RunSegment | RunFitting, insulation: RunInsulation, host: Product, body: StepRef | null): { readonly ref: StepRef; readonly material: string | null } => {
    const rawMaterial: unknown = insulation.material;
    if (rawMaterial !== undefined && typeof rawMaterial !== "string") {
      throw new StepValueError("text", `insulation material must be text, got ${typeof rawMaterial}`);
    }
    const material = typeof rawMaterial === "string" && rawMaterial.trim() !== "" ? rawMaterial : null;
    const guid = guids.derived(`insulation:${el.id}`);
    const name = `${Math.round(insulation.thicknessMm * 100) / 100} mm ${material ? `${material} ` : ""}${insulation.kind}`;
    const placement = host.placement ? geo.placement(host.placement, geo.axis({ x: 0, y: 0, z: 0 })) : null;
    const ref = g.add("IFCCOVERING", [str(guid), $, str255(name), $, $, placement ?? $, body ?? $, $, en("INSULATION")]);
    tally("IfcCovering");
    counts.elements++;
    g.add("IFCRELCOVERSBLDGELEMENTS", [str(guids.rel("IfcRelCoversBldgElements", [host.guid, guid])), $, $, $, host.ref, list([ref])]);
    const bag = new PropertyBag();
    bag.quantity("Qto_CoveringBaseQuantities", { kind: "number", name: "Width", value: insulation.thicknessMm, unit: "mm" });
    bag.set("MutinyBIM_Insulation", { kind: "text", name: "Kind", value: insulation.kind });
    if (insulation.kind === "liner") bag.set("MutinyBIM_Insulation", { kind: "text", name: "Surface", value: insulation.surface ?? "faced" });
    // The R-value as the model holds it: the file has no unit for it, so the label names the one it is in.
    if (insulation.rValue !== undefined) bag.set("MutinyBIM_Insulation", { kind: "number", name: "R-value (h·ft²·°F/Btu)", value: insulation.rValue });
    attachSets(ref, guid, `insulation:${el.id}`, bag);
    return { ref, material };
  };

  const writeBuildingElement = (el: BimElement): void => {
    const system = (el.kind === "run_segment" || el.kind === "run_fitting") && el.domain === "profile" ? els[el.systemId] : undefined;
    const profile = system?.kind === "mep_system" ? services.byId.get(system.systemKind)?.ifc.routeProfile : undefined;
    const routeHint = el.kind === "run_segment" ? profile?.segment : el.kind === "run_fitting" && el.fittingType === "elbow" ? profile?.elbow : undefined;
    const resolved = resolveIfcClass(registry, index, el, el.kind === "part" ? (partTypeOf(el)?.definition ?? null) : null, routeHint);
    // A separation line bounds rooms and is never built.
    let cls: ResolvedIfcClass = el.kind === "space_separator" ? { ...resolved, entity: "IfcVirtualElement", predefinedType: "BOUNDARY", note: null } : resolved;
    const levelId = levelOf(el);
    const placementLevelId = placementLevelOf(el);
    const frame = frameOf(placementLevelId);
    const bag = new PropertyBag();
    let product: Product;
    let spaceHint: string | null = null;
    let hostSpace: string | null = null;
    let planned = false;
    /** Its insulation, tied to it by IfcRelCoversBldgElements, with its own material. */
    const coverings: Array<{ readonly ref: StepRef; readonly material: string | null }> = [];
    /** Where its material layers lie in its placement, or why that can't be said (a wall, slab or roof). */
    let layerPlace: LayerPlace | "side" | "shape" = "shape";

    if (el.kind === "part") {
      const type = partTypeOf(el);
      const where = placementOf(el);
      const mark = el.mark.trim() || null;
      const name = mark ?? type?.definition.typeName ?? null;
      if (where.state === "planned") {
        planned = true;
        spaceHint = where.spaceHint && spaceRefs.has(where.spaceHint) ? where.spaceHint : null;
        product = writeElement(el, cls, name, mark, null, null);
        bag.set("MutinyBIM_Placement", { kind: "text", name: "State", value: "PLANNED" });
        if (where.note) bag.set("MutinyBIM_Placement", { kind: "text", name: "Note", value: where.note });
        counts.planned++;
      } else {
        const placement = geo.placement(frame, geo.turned({ x: where.position.x, y: where.position.y, z: where.offsetMm }, where.rotationDeg));
        let body: StepRef | null = null;
        if (type) {
          try {
            if (type.definition.model && partModelReady(type.definition)) {
              // The same solid the screen, sheets and clash read; its feature boxes are for picking only.
              // One item per rigid piece: a part that doesn't move has one, a part that moves one per body.
              const bodies = partBodyMeshes(type.definition, el.values, "fine");
              // A mesh file's triangles are written with its own numbers, unrounded (`mesh-file.ts`).
              const file = meshFileBodyOf(type.definition);
              body = file ? geo.meshes([meshFileExact(file) ?? bodies[0]!.mesh].map((m) => ({ positions: mountedPositions(m.positions, el.mount), indices: m.indices })), true, true)
                : geo.meshes(bodies.map((b) => ({ positions: mountedPositions(b.mesh.positions, el.mount), indices: b.mesh.indices })), true);
            } else {
              if (type.definition.model) warn(`${el.id}: the geometry engine isn't loaded, so its modeled body is written as its box`);
              const solids = resolveGeometry(type.definition, el.values);
              // One upright prism or cylinder, placed as drawn, is written as itself; anything else as its box.
              const [only] = solids;
              if (!type.definition.model && !el.mount && solids.length === 1 && only?.kind === "extrusion") body = geo.prism(only.profile, only.z, only.height);
              else if (!type.definition.model && el.mount === "on_side" && solids.length === 1 && only?.kind === "extrusion") {
                // Stood on its side, it lies along the part's x: written as that prism, so it comes back the same.
                const [lying] = mountedGeometry([only], el.mount);
                if (lying?.kind === "lying_extrusion") body = geo.lyingPrism(lying.section.map((q) => ({ x: q.y, y: q.z })), lying.x, lying.length);
              }
              else if (!type.definition.model && !el.mount && solids.length === 1 && only?.kind === "cylinder" && only.axis === "z") body = geo.cylinder({ x: only.center[0], y: only.center[1], z: only.center[2] - only.height / 2 }, only.radius, only.height);
              else if (!type.definition.model) {
                // Straight up, parts.pieceAlong returns an ordinary extrusion. A set of posts still has gaps.
                const source = type.definition.source.kind;
                const separate = solids.length > 1 && (source === "ifc" || (source === "script" && solids.every((s) => s.kind === "extrusion")));
                if (separate || type.definition.geometry.some((g) => g.kind === "oriented_extrusion"))
                  body = geo.solids(mountedGeometry(solids, el.mount));
              }
              if (!body) {
                // Its box as it stands: on its side or turned over, not as drawn.
                const box = localBounds(mountedGeometry(solids, el.mount));
                body = geo.box({ x: box.min[0], y: box.min[1], z: box.min[2] }, { x: box.max[0], y: box.max[1], z: box.max[2] });
              }
            }
          } catch (err) {
            console.error("[bim-ifc] part geometry did not resolve; exported without a body", { partId: el.id, err });
            warn(`${el.id}: its part geometry did not resolve, so it has no body in the file`);
          }
        }
        product = writeElement(el, cls, name, mark, placement, body);
        bag.set("MutinyBIM_Placement", { kind: "text", name: "State", value: "PLACED" });
      }
      if (type) {
        const t = writeType(`${type.id}|${cls.entity}`, cls.typeEntity ?? "IfcBuildingElementProxyType", cls.typePredefinedType ?? cls.predefinedType, type.definition.typeName, type.definition.familyName, (() => {
          const tb = new PropertyBag();
          partValues(tb, type.definition, type.definition.typeValues, "type");
          return tb;
        })(), {}, cls.objectType);
        t.members.push(product.ref);
        partValues(bag, type.definition, el.values, "instance");
      } else warn(`${el.id}: its part type ${el.typeId} is not in the model`);
    } else if (el.kind === "wall") {
      const dx = el.end.x - el.start.x;
      const dy = el.end.y - el.start.y;
      const base = wallBaseAtMm(el, 0);
      const placement = geo.placement(frame, geo.turned({ x: el.start.x, y: el.start.y, z: base }, (Math.atan2(dy, dx) * 180) / Math.PI));
      // Stations are above the level. The product placement already includes the first base offset.
      const profile = wallBodyProfile(el);
      const body = profile && profile.some(p => p.baseMm !== base || p.topMm !== base + el.height)
        ? geo.elevationPrism([
          ...profile.map(p => ({ x: p.atMm, y: p.baseMm - base })),
          ...profile.map(p => ({ x: p.atMm, y: p.topMm - base })).reverse(),
        ], el.thickness)
        : geo.strip(Math.hypot(dx, dy), el.thickness, el.height);
      product = writeElement(el, cls, el.wallType || null, null, placement, body);
      layerPlace = wallLayerPlace(el.thickness, elementTypeValue(els, el, MATERIAL_EXTERIOR_SIDE_KEY)) ?? "side";
      if (cls.typeEntity && el.wallType && !elementTypeOf(els, el)) writeType(`wall:${el.wallType}|${cls.entity}`, cls.typeEntity, cls.predefinedType, el.wallType, null, null, {}, cls.objectType).members.push(product.ref);
    } else if (el.kind === "slab") {
      const plane = slabTop(el);
      const holes = el.placement?.kind === "area" ? el.placement.holes : undefined;
      const placement = geo.placement(frame, geo.axis({ x: 0, y: 0, z: plane.topMm }));
      product = writeElement(el, cls, null, null, placement, geo.prism(el.outline, -el.thickness, el.thickness, holes, plane.tilt));
      // Placed at its top face, its body below: a sloped one's layers don't run straight down.
      if (!plane.tilt) layerPlace = flatLayerPlace(0);
      // The body is the slab's own prism. Turned-down edges hang below it and aren't in the file; the slab itself is unchanged.
      const turned = readSlabEdgeThickenings(el).resolved.length;
      if (turned > 0) warn(`${el.id}: its ${turned} turned-down edge${turned === 1 ? "" : "s"} below the slab (concrete the model measures) ${turned === 1 ? "is" : "are"} not in the file; the slab is written at its stated thickness`);
    } else if (el.kind === "opening") {
      // Turned with its host and boxed through it, from its sill to its head, so a reader sees the door's own shape.
      const hostEl = els[el.hostId];
      const line = hostEl ? hostLineOf(hostEl, els) : null;
      const v = hostVoidsOf(els, el.hostId).find((x) => x.elementId === el.id);
      // The door's or window's own bottom: the hole can reach below it (`OPENING_CUT_KEYS`), and the box below is the hole's.
      const sill = v ? Math.min(...v.profile.map((q) => q.y)) + openingCutOf(el, els).below : 0;
      // The host's base is measured from the host's level; the opening is placed in its own level's frame, which
      // can be another storey (a door on Level 2 in a wall standing on Level 1). Move the base into that frame.
      const frameZ = (levelId: string | null): number => (levelId ? (levelElevations.get(levelId) ?? 0) : 0);
      const wallBase = hostEl ? wallBaseAtMm(hostEl, el.offset) : 0;
      const hostBase = hostEl ? wallBase + frameZ(placementLevelOf(hostEl)) - frameZ(placementLevelOf(el)) : 0;
      const angle = line ? (Math.atan2(line.end.y - line.start.y, line.end.x - line.start.x) * 180) / Math.PI : 0;
      const depth = line?.widthMm ?? 0;
      const offset = openingFillOffsetMm(el);
      const across = offset ?? 0;
      const field = offset !== null && cls.classId ? registry.getClass(cls.classId)?.ifc?.import?.options?.fillDepthField : undefined;
      const measured = typeof field === "string" ? elementTypeValue(els, el, field) : undefined;
      const fillDepth = typeof measured === "number" && measured > 0 ? measured : depth;
      const placement = geo.placement(frame, geo.turned({ x: el.position.x, y: el.position.y, z: hostBase + sill }, angle));
      // The hole it cuts: the void's own width and height, through the host's thickness, measured from this placement.
      if (v && depth > 0) {
        const along = v.profile.map((q) => q.x - el.offset);
        const up = v.profile.map((q) => q.y - sill);
        voidBoxes.set(el.id, { min: { x: Math.min(...along), y: -depth / 2 - across, z: Math.min(...up) }, max: { x: Math.max(...along), y: depth / 2 - across, z: Math.max(...up) } });
      }
      // An opening no class takes is a proxy, which the schema asks to be named: its kind in words ("Cased opening").
      const mark = el.mark.trim() || null;
      const kindWords = el.openingType.replace(/[_\s]+/g, " ").trim();
      const openingName = mark ?? (cls.entity === PROXY && kindWords ? kindWords.charAt(0).toUpperCase() + kindWords.slice(1) : null);
      // An opening nothing fills, that no class writes as an element of its own, is the hole itself: written as the
      // opening element, with the hole as its body, it voids its host and is never a solid box standing in the hole.
      if (v?.role === "open" && cls.entity === PROXY) {
        const box = voidBoxes.get(el.id);
        cls = { ...cls, entity: "IfcOpeningElement", predefinedType: "OPENING", objectType: el.openingType === "opening" ? null : el.openingType, typeEntity: null, note: null };
        holeProducts.add(el.id);
        product = writeElement(el, cls, openingName, mark, placement, box ? geo.box(box.min, box.max) : null);
      } else {
      let body: StepRef | null = null;
      if (el.width > 0 && el.height > 0 && depth > 0) {
        // A pocket door goes out with the frame and closed leaf the model draws.
        if (el.openingType === "door" && activePocket(el)) {
          const parts = classSolidsOf(el, { elements: els, floorMm: 0 }, registry);
          if (parts) body = geo.openingParts(parts, { ...el.position, z: wallBase + sill }, angle);
        } else if (el.openingType === "door" && elementTypeValue(els, el, "architecture.glazed_leaf") === true) {
          const operation = elementTypeValue(els, el, "architecture.door_operation");
          // Blank operations fall back to the handing or default swing in Architecture.
          if (typeof operation !== "string" || !operation.trim() || /^SINGLE_SWING_(LEFT|RIGHT)$/i.test(operation.trim())) {
            const parts = classSolidsOf(el, { elements: els, floorMm: 0 }, registry);
            if (parts?.some(p => p.look === "glazing")) body = geo.openingParts(parts, { ...el.position, z: wallBase + sill }, angle);
          }
        }
        body ??= geo.box({ x: -el.width / 2, y: -fillDepth / 2, z: 0 }, { x: el.width / 2, y: fillDepth / 2, z: el.height });
      }
      const resolveIfcDoorOp = (): Readonly<Record<string, StepValue>> => {
        const stated = statedEnum("OperationType", elementTypeValue(els, el, "architecture.door_operation"));
        if (stated) return stated;
        const hand = elementTypeValue(els, el, "architecture.door_handing");
        const h = typeof hand === "string" ? hand.trim().toUpperCase() : "";
        if (h === "RH" || h === "RHR") return { OperationType: en("SINGLE_SWING_RIGHT") };
        if (h === "LH" || h === "LHR") return { OperationType: en("SINGLE_SWING_LEFT") };
        // The imported GlobalId identifies a door whose operation the source didn't provide in a form we can keep.
        // Don't turn that into a specific swing on re-export. Keep the existing default for newly drawn doors.
        return { OperationType: en(importedGlobalId(el) ? "NOTDEFINED" : "SINGLE_SWING_LEFT") };
      };
      const extraOpening: Record<string, number | StepValue> = {
        OverallWidth: el.width,
        OverallHeight: el.height,
        ...(el.openingType === "door" ? resolveIfcDoorOp() : {}),
        ...(el.openingType === "window" ? statedEnum("PartitioningType", elementTypeValue(els, el, "architecture.window_partitioning")) : {}),
      };
      product = writeElement(el, cls, openingName, mark, placement, body, extraOpening);
      }
    } else if (el.kind === "run_segment") {
      const placement = geo.placement(frame, geo.axis({ x: 0, y: 0, z: 0 }));
      const s = el.size;
      const section = sectionOf(s);
      const system = els[el.systemId];
      const systemName = system?.kind === "mep_system" ? system.name.trim() : "";
      const dimensions = `${Object.values(section).map((value) => Math.round(value * 10) / 10).join("x")} mm`;
      const shapeName = s.shape === "oval" || s.shape === "round" ? ` ${s.shape}` : "";
      const name = `${dimensions}${shapeName} ${systemName || cls.classLabel || el.domain}`;
      if (s.shape === "conduit") {
        const envelope = tradeSizeEnvelope(s);
        if (!envelope) warn(`${el.id}: the outside diameter is unknown. The body uses the trade size. Verify clearances against the selected product.`);
        else if (envelope.basis === "upper_bound") warn(`${el.id}: the body uses an upper bound for outside diameter. Verify the selected product before fabrication.`);
      }
      const bounds = s.shape === "conduit" ? conduitEnds(el) : el.domain === "profile" ? straightPiece(els, el) : el;
      if (bounds !== el) segmentEnds.set(el.id, bounds);
      // Flex is the tube the 3D view draws along its curve. A duct with flat sides lies the way the kernel draws it, as its ports and the fittings at its ends do: plumb, nothing else says which way it is turned.
      const body = el.flex
        ? (() => {
            const mesh = fittingMesh({ family: null, tubes: [{ rings: flexRings(el), faceted: false }], plates: [], faces: {}, takeoffs: {} });
            return geo.mesh(mesh.positions, mesh.indices, false);
          })()
        : s.shape === "rect" && s.openWallMm !== undefined
          ? geo.sweepOpenSection(bounds.start, bounds.end, s.width, s.height, s.openWallMm)
          : geo.sweep(bounds.start, bounds.end, bodySectionOf(s), hasFlatSides(s) ? widthAxisOf(el.id, () => segmentWidthAxis(els, el)) : undefined);
      product = writeElement(el, cls, name, null, placement, body);
      for (const [dimension, value] of Object.entries(section)) {
        if (!(value > 0)) continue;
        const path = `run.${dimension}`;
        const declared = cls.classId ? registry.field(cls.classId, path) : undefined;
        const provided = cls.classId && fields.getClass(cls.classId) ? fields.field(cls.classId, path) : undefined;
        bag.put((declared ?? provided)?.ifc ?? null, { kind: "number", name: dimension, value, unit: "mm", measure: "IFCPOSITIVELENGTHMEASURE" }, "MutinyBIM_Run");
      }
      if (s.shape === "rect" && s.openWallMm !== undefined) bag.set("MutinyBIM_Run",
        { kind: "number", name: "openWallMm", value: s.openWallMm, unit: "mm", measure: "IFCPOSITIVELENGTHMEASURE" });
      // The declared diameter is the trade size. The body uses an envelope, which cannot identify the product.
      if (s.shape === "conduit") bag.set("MutinyBIM_Run", { kind: "text", name: "conduitType", value: s.conduitType });
      if (s.shape === "pipe" && cls.entity === "IfcPipeSegment") {
        if (s.nominalMm > 0) bag.set("Pset_PipeSegmentTypeCommon", { kind: "number", name: "NominalDiameter", value: s.nominalMm, unit: "mm", measure: "IFCPOSITIVELENGTHMEASURE" });
        bag.set("MutinyBIM_Run", { kind: "text", name: "material", value: s.material });
        if (s.materialId !== undefined) bag.set("MutinyBIM_Run", { kind: "text", name: "materialId", value: s.materialId });
        if (s.spec !== undefined) bag.set("MutinyBIM_Run", { kind: "text", name: "spec", value: s.spec });
      }
      // What a pipe carries, in the unit its stored flow counts in. A flow rate goes on its ports below, as a duct's does.
      if (el.domain === "pipe" && el.flow > 0) {
        const sk = system?.kind === "mep_system" ? system.systemKind : undefined;
        const unit = pipeFlowUnitOf(sk, services);
        const load = Object.hasOwn(PIPE_LOADS, unit) ? PIPE_LOADS[unit] : undefined;
        if (load) bag[load.quantity ? "quantity" : "set"](load.set, { kind: "number", name: load.name, value: load.as ? fromSI(toSI(el.flow, load.unit), load.as) : el.flow, unit: load.as ?? load.unit });
        else if (unit !== "GPM") {
          const rules = serviceRoutingRules(sk ?? "", services);
          warn(`${el.id}: it carries ${Math.round(el.flow * 100) / 100}, but its system (${rules.label}) doesn't say in what unit, so that number isn't in the file. To send it, put the pipe on a system whose kind counts its flow, then export again.`);
        }
      }
      if (el.insulation) {
        const t = el.insulation.thicknessMm;
        const drawn = bodySectionOf(s);
        // A wrap is outside the metal (a pipe's outside diameter), a liner inside it.
        const outside: Section = el.insulation.kind === "liner" ? drawn : "diameter" in drawn ? { diameter: drawn.diameter + 2 * t } : { width: drawn.width + 2 * t, height: drawn.height + 2 * t };
        // A flex run is drawn along its curve (`flexRings`), which a straight sweep wouldn't follow: its insulation is a
        // closed hollow tube over the same rings, the inside of a wrap on the flex's own surface, the outside of a liner.
        const ends = el.flex ? el : coveringBounds(el);
        const mesh = el.flex ? insulationMesh(el, flexRings(el), { x: 0, y: 0, z: 0 }) : null;
        const body = el.flex ? mesh && geo.mesh(mesh.positions, mesh.indices, true)
          : "lengthMm" in ends && ends.lengthMm <= 0 ? null
          : geo.sweepHollow(ends.start, ends.end, outside, t, hasFlatSides(s) ? widthAxisOf(el.id, () => segmentWidthAxis(els, el)) : undefined);
        if (!body) warn(`${el.id}: its insulation is in the file with its thickness but no shape: it is as thick as the run is wide, or the run has no length. Check its insulation, then export again.`);
        coverings.push(writeInsulation(el, el.insulation, product, body));
      }
    } else if (el.kind === "run_fitting") {
      // Placed at its own point; the body is the library shape the 3D view draws, or a leg to each port when the library has none.
      const at = el.position;
      const placement = geo.placement(frame, geo.axis(at));
      let body: StepRef | null = null;
      let unresolved = false;
      try {
        const resolved = fittingBody(els, el);
        const mesh = fittingMesh(resolved);
        body = geo.mesh(mesh.positions.map((v, i) => v - (i % 3 === 0 ? at.x : i % 3 === 1 ? at.y : at.z)), mesh.indices, false);
        if (el.domain === "profile" || el.domain === "conduit") fittingFaces.set(el.id, resolved.faces);
      } catch (err) {
        console.error("[bim-ifc] fitting geometry did not resolve; exported as a leg to each port", { fittingId: el.id, err });
        unresolved = true;
      }
      // A stored port with no size has no section to sweep: its leg is left out and the report says so.
      const sized = el.ports.filter((port) => typeof port.size === "object" && port.size !== null);
      if (!body && sized.length < el.ports.length) warn(`${el.id}: ${el.ports.length - sized.length} of this fitting's ports ${el.ports.length - sized.length === 1 ? "has" : "have"} no size, so no leg is drawn to ${el.ports.length - sized.length === 1 ? "it" : "them"}. Draw the fitting again, then export again.`);
      // A plumb leg with flat sides lies the way the fitting's port there does.
      const trunk = el.host ? els[el.host.segmentId] : undefined;
      const trunkAlong = trunk?.kind === "run_segment" ? { x: trunk.end.x - trunk.start.x, y: trunk.end.y - trunk.start.y, z: trunk.end.z - trunk.start.z } : undefined;
      body ??= geo.legs(sized.map((port) => ({ start: { x: 0, y: 0, z: 0 }, end: { x: port.position.x - at.x, y: port.position.y - at.y, z: port.position.z - at.z }, section: bodySectionOf(port.size), across: widthAxisOf(el.id, () => fittingWidthAt(els, el, port, trunkAlong)) })));
      if (!body) warn(unresolved ? `${el.id}: its fitting shape did not resolve and it has no ports with length, so it has no body in the file` : `${el.id}: its fitting has no library body and no ports with length, so it has no body in the file`);
      else if (unresolved) warn(`${el.id}: its fitting shape did not resolve, so it is written as a leg to each port`);
      product = writeElement(el, cls, stringField(el, "mark") ?? stringField(el, "label"), stringField(el, "mark"), placement, body);
      // Its make and settings, so they come back on import.
      putFittingMake(bag, el);
      if (el.insulation) {
        const mesh = elbowLayer(el);
        const layer = mesh ? geo.mesh(mesh.positions, mesh.indices, true) : null;
        coverings.push(writeInsulation(el, el.insulation, product, layer));
        if (!layer) shapelessInsulation.add(el.id);
      }
    } else if (el.kind === "ceiling") {
      // The board the 3D view draws: its outline, less its holes, from its underside up, as thick as it is. In its room when it has one.
      const placement = geo.placement(frame, geo.axis({ x: 0, y: 0, z: 0 }));
      if (ceilingSlope(el)) warn(`${el.id}: a sloped ceiling is written flat at its stated height, so its body is only right where that height is measured`);
      product = writeElement(el, cls, ceilingRole(el).label, null, placement, geo.prism(el.outline, el.heightMm, ceilingThicknessMm(el), Array.isArray(el.holes) ? el.holes : []));
      hostSpace = el.spaceId && spaceRefs.has(el.spaceId) ? el.spaceId : null;
    } else if (el.kind === "column") {
      const baseLevel = levelId ? els[levelId] : undefined;
      const floorMm = baseLevel?.kind === "level" ? baseLevel.elevationMm : 0;
      const span = columnVerticalSpan(els, el, floorMm);
      const topTie = el.placement?.kind === "point" || el.placement?.kind === "line" ? el.placement.topLevelId : undefined;
      const topStorey = topTie && topTie === span.topLevelId ? storeys.get(topTie) : undefined;
      if (topStorey) bag.set("MutinyBIM_Placement", { kind: "text", name: "TopStorey", value: topStorey.guid });
      const rotation = el.placement?.kind === "point" && el.placement.rotationDeg ? el.placement.rotationDeg : 0;
      const placement = geo.placement(frame, geo.turned({ x: el.position.x, y: el.position.y, z: span.baseZMm - floorMm }, rotation));
      // In the column's own turned frame. An instance outline takes precedence over the nominal profile.
      const catalogue = el.sectionOutline ? null : catalogueSectionOf(el, els);
      const own = memberSectionOutline(el) ?? catalogue?.outline;
      const hole = own && memberSectionHoleOutline(el);
      if (catalogue) recordCatalogue(bag, catalogue);
      const body = !(span.heightMm > 0)
        ? null
        : own
          ? geo.prism(own, 0, span.heightMm, hole ? [hole] : catalogue?.holes)
          : el.size.x > 0 && el.size.y > 0 ? geo.box({ x: -el.size.x / 2, y: -el.size.y / 2, z: 0 }, { x: el.size.x / 2, y: el.size.y / 2, z: span.heightMm }) : null;
      const mark = stringField(el, "mark") ?? (typeof el.values?.mark === "string" && el.values.mark.trim() ? el.values.mark.trim() : null);
      const name = mark ?? catalogue?.name ?? (typeof el.values?.["struct.section"] === "string" ? el.values["struct.section"] : null) ?? el.material;
      product = writeElement(el, cls, name, mark, placement, body);
    } else if (el.kind === "beam") {
      const dx = el.end.x - el.start.x;
      const dy = el.end.y - el.start.y;
      const len = Math.hypot(dx, dy);
      const p = el.placement?.kind === "line" ? el.placement : null;
      const dim = beamDimensions(els, el);
      let depth = dim.depthMm;
      let width = dim.widthMm;
      const profile = el.sectionOutline ? null : catalogueSectionOf(el, els);
      const classParts = !profile && hasSectionCatalogue(el) ? null : classSolidsOf(el, { elements: els, floorMm: 0 }, activeClassRegistry(), "check");
      if (classParts && classParts.length > 0 && len > 1e-3) {
        const nx = -dy / len;
        const ny = dx / len;
        let minZ = Infinity;
        let maxZ = -Infinity;
        let minW = Infinity;
        let maxW = -Infinity;
        for (const part of classParts) {
          const blocks = part.shape.form === "prisms" ? part.shape.blocks : part.shape.form === "prism" ? [part.shape] : [];
          for (const b of blocks) {
            minZ = Math.min(minZ, b.z0);
            maxZ = Math.max(maxZ, b.z1);
            for (const q of b.outline) {
              const proj = (q.x - el.start.x) * nx + (q.y - el.start.y) * ny;
              minW = Math.min(minW, proj);
              maxW = Math.max(maxW, proj);
            }
          }
        }
        if (Number.isFinite(minZ) && Number.isFinite(maxZ) && maxZ - minZ > 1) depth = maxZ - minZ;
        if (Number.isFinite(minW) && Number.isFinite(maxW) && maxW - minW > 1) width = maxW - minW;
      }
      // A class whose body is a mesh (a precast tee's or inverted tee's outline swept along the beam) writes that mesh, not the box around it.
      const meshes = classParts && len > 1e-3 ? classParts.flatMap((part) => (part.shape.form === "mesh" ? [part.shape] : [])) : [];
      // Its corners are in the storey's frame (plan x, y; z above the storey), so it is placed at the storey's origin.
      const meshBody = meshes.length > 0 && meshes.length === classParts?.length ? geo.meshes(meshes.map((m) => ({ positions: m.positionsMm, indices: m.indices })), false) : null;
      // A stored outline or an explicit mesh is authoritative. Otherwise sweep the catalogue's actual
      // profile, never the display body's outer rectangle or its exaggerated web and flange thicknesses.
      const catalogue = meshBody ? null : profile;
      const stored = memberSectionOutline(el) ?? catalogue?.outline;
      // Top at the beam's line, as the beam is drawn (beamSectionMesh), and the justification taken from the outline's own depth.
      const box = stored && sectionOutlineBox(stored);
      const own = stored && box ? beamSectionFromTop(stored, box.maxY) : undefined;
      // The void moves with the outline, so the section's top stays on the beam's line.
      const hole = stored && memberSectionHoleOutline(el);
      const ownHole = hole && box ? beamSectionFromTop(hole, box.maxY) : undefined;
      if (box) depth = box.depth;
      if (catalogue) recordCatalogue(bag, catalogue);
      const startOff = p?.startOffsetMm ?? 0;
      const endOff = p?.endOffsetMm ?? 0;
      const vAlign = p?.vertical ?? "top";
      const zShift = vAlign === "bottom" ? depth : vAlign === "center" ? depth / 2 : 0;
      const isSloped = Math.abs(endOff - startOff) > 1e-3;
      const field = elementTypeValue(els, el, "struct.section");
      const sectionName = catalogue?.name ?? (field === undefined || typeof field === "string" ? field?.trim() || el.sectionName.trim() : "");
      const ownBody = own && len > 1e-3
        ? geo.sweepOutline({ x: el.start.x, y: el.start.y, z: startOff + zShift }, { x: el.end.x, y: el.end.y, z: endOff + zShift }, own, sectionName || undefined, ownHole)
        : null;
      const stated = beamSizeComponents(els, el);
      const axisOnly = !ownBody && !meshBody && !classParts?.length && (stated.widthMm === undefined || stated.depthMm === undefined);
      if (axisOnly) {
        // An incomplete section has a reference line but no physical volume. Keep whichever dimension was stated.
        bag.set("MutinyBIM_Placement", { kind: "text", name: "SectionSource", value: "AxisOnly" });
        if (stated.widthMm !== undefined) bag.set("MutinyBIM_Placement", { kind: "number", name: "SectionWidth", value: stated.widthMm, unit: "mm" });
        if (stated.depthMm !== undefined) bag.set("MutinyBIM_Placement", { kind: "number", name: "SectionDepth", value: stated.depthMm, unit: "mm" });
        warn(`${el.id}: beam section is incomplete. Only the reference axis is written, without a solid or volume.`);
      }
      // A plain rectangle uses the exact same section frame as the kernel's clash and drawing bodies.
      const roll = p && !axisOnly && !stored && !classParts?.length
        ? rolledLineSection({ ...p, start: el.start, end: el.end }, width, depth) : null;
      if (roll && p && p.rollDeg !== undefined) {
        bag.set("MutinyBIM_Placement", { kind: "number", name: "RollDeg", value: p.rollDeg });
        bag.set("MutinyBIM_Placement", { kind: "text", name: "Lateral", value: p.lateral });
      }
      const placement = isSloped || roll || meshBody || ownBody || axisOnly
        ? geo.placement(frame, geo.axis({ x: 0, y: 0, z: 0 }))
        : geo.placement(frame, geo.turned({ x: el.start.x, y: el.start.y, z: startOff + zShift - depth }, (Math.atan2(dy, dx) * 180) / Math.PI));
      const body = axisOnly
        ? geo.polyline3d(context, [{ ...el.start, z: startOff }, { ...el.end, z: endOff }])
        : ownBody ?? meshBody ?? (len > 0
          ? isSloped || roll
            ? geo.plumbSweep(
                { x: el.start.x, y: el.start.y, z: roll ? startOff : startOff + zShift - depth / 2 },
                { x: el.end.x, y: el.end.y, z: roll ? endOff : endOff + zShift - depth / 2 },
                { width, height: depth }, roll,
              )
            : // Its section swept along its axis (local x), as a beam is: an importer reads the sweep as the beam's line.
              geo.sweep({ x: 0, y: 0, z: depth / 2 }, { x: len, y: 0, z: depth / 2 }, { width, height: depth })
          : null);
      const mark = stringField(el, "mark") ?? (typeof el.values?.mark === "string" && el.values.mark.trim() ? el.values.mark.trim() : null);
      const name = mark ?? (sectionName || null);
      product = writeElement(el, cls, name, mark, placement, body);
      if (sectionName) bag.set("MutinyBIM_Element", { kind: "text", name: "SectionName", value: sectionName });
      // Preserve the reference face independently of the sweep's origin.
      bag.set("MutinyBIM_Placement", { kind: "text", name: "Vertical", value: vAlign });
    } else {
      // Every other kind: placed at its stated point, with a body where the kernel states a box (e.g. pad footings).
      const pos: unknown = Reflect.get(el, "position");
      const p = typeof pos === "object" && pos !== null ? { x: finite(Reflect.get(pos, "x")), y: finite(Reflect.get(pos, "y")), z: finite(Reflect.get(pos, "z")) } : null;
      const rotation = numberField(el, "rotationDeg") ?? 0;
      const offsetZ = el.kind === "component" && el.placement?.kind === "point" ? el.placement.offsetMm : 0;
      // A kind whose row states a body (a roof, a stair): placed in its storey's frame, where that body is measured.
      const row = kindRowOf(el.kind);
      const solidFace = row?.solid;
      const line = row?.shape?.polyline3d;
      const placement = solidFace || line ? geo.placement(frame, geo.axis({ x: 0, y: 0, z: 0 })) : p ? geo.placement(frame, geo.turned({ x: p.x, y: p.y, z: p.z + offsetZ }, rotation)) : null;
      const pileLengthMm = el.kind === "component" ? pileLengths.get(el.id) : undefined;
      let body: StepRef | null = null;
      let dimensions: Readonly<Record<string, number>> | undefined;
      if (solidFace || line) {
        // A skipped storey still contributes its elevation to the placement frame.
        // Convert world geometry into that same frame even when containment falls back to the building.
        const floorMm = placementLevelId ? levelElevations.get(placementLevelId) ?? 0 : 0;
        const down = (q: Vec3): Vec3 => ({ x: q.x, y: q.y, z: q.z - floorMm });
        try {
          const shape = solidFace?.(el, { elements: els, floorMm, whole: true });
          if (!solidFace && line) {
            const path = line(el, els);
            if (path) body = geo.polyline3d(context, path.map(down));
          } else if (shape?.form === "run") body = geo.sweep(down(shape.a), down(shape.b), bodySectionOf(shape.size));
          else if (shape?.form === "mesh") {
            const vertexCount = Math.floor(shape.positionsMm.length / 3);
            const shifted = new Float64Array(vertexCount * 3);
            for (let i = 0; i < shifted.length; i += 3) {
              shifted[i] = shape.positionsMm[i] ?? 0;
              shifted[i + 1] = shape.positionsMm[i + 1] ?? 0;
              shifted[i + 2] = (shape.positionsMm[i + 2] ?? 0) - floorMm;
            }
            body = geo.mesh(shifted, shape.indices, false);
          } else if (shape) {
            const blocks = shape.form === "prisms" ? shape.blocks : [shape];
            body = geo.blocks(blocks.map((b) => ({ ...b, z0: b.z0 - floorMm, z1: b.z1 - floorMm })));
            // One flat body (a flat roof): its layers are built down from its top face.
            const [first] = blocks;
            if (first && blocks.every((b) => Math.abs(b.z0 - first.z0) < 0.5 && Math.abs(b.z1 - first.z1) < 0.5)) layerPlace = flatLayerPlace(first.z1 - floorMm);
          }
        } catch (err) {
          console.error("[bim-ifc] a kind's body did not resolve; exported without a body", { elementId: el.id, kind: el.kind, err });
        }
        if (!body && line && !solidFace) warn(`${el.id}: no valid 3D path was available, so the record was written without a body. Check the path points and their elevations.`);
        else if (!body) warn(`${el.id}: the model has no shape for this ${(kindRowOf(el.kind)?.label ?? el.kind).toLowerCase()}, so it has no body in the file. Open it in a 3D view: if it is missing there too, fix it in the model and export again`);
      } else if (el.kind === "component" && el.category === "footing" && el.size.x > 0 && el.size.y > 0) {
        // Use the same class body as sections and takeoff. Only the pad class
        // supplies a default depth. A fabricated depth becomes real concrete on re-import.
        const parts = classSolidsOf(el, { elements: els, floorMm: 0 }, registry);
        const shape = parts?.length === 1 ? parts[0]?.shape : null;
        const stepSlabs = parts && parts.length > 1 ? parts.map((x) => x.shape) : null;
        if (stepSlabs && stepSlabs.every((sh) => sh.form === "prism" && sh.z1 > sh.z0)) {
          // A footing drawn as several slabs (a stepped bottom, or a strip that butts to pads) is written as those slabs, in the footing's own frame.
          const turn = (-el.rotationDeg * Math.PI) / 180;
          const local = (q: { x: number; y: number }) => ({ x: (q.x - el.position.x) * Math.cos(turn) - (q.y - el.position.y) * Math.sin(turn), y: (q.x - el.position.x) * Math.sin(turn) + (q.y - el.position.y) * Math.cos(turn) });
          body = geo.solids(stepSlabs.flatMap((sh) => (sh.form === "prism" ? [{ kind: "extrusion" as const, profile: sh.outline.map(local), z: sh.z0 - offsetZ, height: sh.z1 - sh.z0 }] : [])));
        } else if (shape?.form === "prism" && shape.z1 > shape.z0) {
          // A footing with a stated polygon footprint (`struct.footing_outline`), or a strip trimmed where it butts to pads
          // (`struct.footing_butts_to`), is written as its drawn outline extruded, in the footing's own frame, never as its size box.
          const polygonal = (typeof el.values?.["struct.footing_outline"] === "string" || typeof el.values?.["struct.footing_butts_to"] === "string") && shape.outline.length >= 3;
          const turn = (-el.rotationDeg * Math.PI) / 180;
          body = polygonal
            ? geo.prism(shape.outline.map((p) => ({ x: (p.x - el.position.x) * Math.cos(turn) - (p.y - el.position.y) * Math.sin(turn), y: (p.x - el.position.x) * Math.sin(turn) + (p.y - el.position.y) * Math.cos(turn) })), shape.z0 - offsetZ, shape.z1 - shape.z0)
            : geo.box({ x: -el.size.x / 2, y: -el.size.y / 2, z: shape.z0 - offsetZ }, { x: el.size.x / 2, y: el.size.y / 2, z: shape.z1 - offsetZ });
        } else {
          warn(`${el.id}: this footing has no block to export. Check its thickness and class. The file keeps the footing without a body.`);
        }
      } else if (el.kind === "component" && el.category === "pedestal" && el.size.x > 0) {
        // The class body (its stated height up from its bottom), as sections and takeoff use it: a box in the pedestal's own
        // frame, or a round shaft of its width. One with no stated height keeps no body, and says so.
        const parts = classSolidsOf(el, { elements: els, floorMm: 0 }, registry);
        const shape = parts?.length === 1 ? parts[0]?.shape : null;
        if (shape?.form === "prism" && shape.z1 > shape.z0) {
          body = elementTypeValue(els, el, "struct.pedestal_shape") === "round"
            ? geo.sweep({ x: 0, y: 0, z: shape.z0 - offsetZ }, { x: 0, y: 0, z: shape.z1 - offsetZ }, { diameter: el.size.x })
            : geo.box({ x: -el.size.x / 2, y: -el.size.y / 2, z: shape.z0 - offsetZ }, { x: el.size.x / 2, y: el.size.y / 2, z: shape.z1 - offsetZ });
        } else {
          warn(`${el.id}: this pedestal has no height to export. Set its pedestal height. The file keeps the pedestal without a body.`);
        }
      } else if (el.kind === "component" && cls.entity === "IfcReinforcingBar" && el.placement?.kind === "point") {
        // Straight bars are centered on local X. The occurrence placement already
        // carries the rotation and level offset. Leave grade, role and surface unspecified.
        const { x: length, y: diameter } = el.size;
        body = geo.sweep({ x: -length / 2, y: 0, z: 0 }, { x: length / 2, y: 0, z: 0 }, { diameter });
        dimensions = { NominalDiameter: diameter, BarLength: length };
      } else if (el.kind === "component" && pileLengthMm !== undefined) {
        body = geo.sweep({ x: 0, y: 0, z: -pileLengthMm }, { x: 0, y: 0, z: 0 }, { diameter: el.size.x });
      } else if (el.kind === "component" && keepsOwnHeight(el.category) && el.size.x > 0 && el.size.y > 0) {
        // Furniture and casework: the box the 3D view draws, so another tool shows it and a re-import keeps its height.
        const height = componentHeightMm(el);
        const bottom = componentBaseMm(el) - offsetZ;
        if (height !== null) body = geo.box({ x: -el.size.x / 2, y: -el.size.y / 2, z: bottom }, { x: el.size.x / 2, y: el.size.y / 2, z: bottom + height });
      } else if (el.kind === "component" && p) {
        const parts = classSolidsOf(el, { elements: els, floorMm: 0 }, registry, "check");
        if (parts) {
          body = geo.classPrisms(parts, { ...p, z: p.z + offsetZ }, rotation);
          if (!body) warn(`${el.id}: its class has no complete set of upright prisms to export. The file keeps the component without a body.`);
        } else if (el.category === "floor_finish" && el.placement?.kind === "point") {
          // Without a class solid, only the sample footprint is known. Its
          // placement carries the turn and elevation. Keep the face open.
          if ([el.size.x, el.size.y].every((span) => Number.isFinite(span) && span >= 0.01)) {
            const corners = rectCorners({ x: 0, y: 0 }, el.size);
            body = geo.mesh(corners.flatMap(({ x, y }) => [x, y, 0]), [0, 1, 2, 0, 2, 3], false);
          } else warn(`${el.id}: its finish footprint has no usable dimensions. The file keeps the component without a body.`);
        }
      }
      const mark = stringField(el, "mark") ?? (el.kind !== "load_point" && "values" in el && el.values && typeof el.values.mark === "string" && el.values.mark.trim() ? el.values.mark.trim() : null);
      // A record's own name (a grading surface's "Existing Grade") after its mark and label.
      const name = mark ?? stringField(el, "label") ?? stringField(el, "name") ?? stringField(el, "typeName") ?? stringField(el, "sectionName");
      product = writeElement(el, cls, name, mark, placement, body, dimensions);
    }

    // A hole has no type here: its type's values stay on the model.
    const elementType = el.kind === "part" || holeProducts.has(el.id) ? null : namedElementType(els, el);
    if (elementType) {
      const tb = new PropertyBag();
      parameterValues(tb, elementType.values ?? {}, "MutinyBIM_Type", cls.typeEntity ?? undefined);
      // A door type has no partitioning attribute and a window type no operation, so the one that doesn't apply is never written.
      const extraEnums: Record<string, StepValue> = {
        ...statedEnum("OperationType", elementType.values?.["architecture.door_operation"]),
        ...statedEnum("PartitioningType", elementType.values?.["architecture.window_partitioning"]),
      };
      writeType(`etype:${elementType.id}|${cls.entity}`, cls.typeEntity ?? "IfcBuildingElementProxyType", cls.predefinedType, elementType.name, null, tb, extraEnums, cls.objectType).members.push(product.ref);
    }
    organizationSets(bag, el);
    // The subclass it is, so a reader can tell it from its parent where they share an IFC entity and predefined type
    // (a steel column and a plain column are both IfcColumn COLUMN in other tools' files). A class it names that this
    // model doesn't have is named too, as the proxy it is written as can't say.
    const ownClass = "classId" in el && typeof el.classId === "string" && el.classId !== "" ? el.classId : cls.classId;
    if (ownClass && (registry.getClass(ownClass)?.parent !== undefined || !registry.getClass(ownClass))) bag.set("MutinyBIM_Element", { kind: "text", name: "Class", value: ownClass });
    let materialName: string | undefined;
    if (el.kind === "run_segment" && el.size.shape === "pipe" && cls.entity === "IfcPipeSegment") {
      const material = pipeMaterialOf(el.size);
      const spec = specOfSize(el.size);
      materialName = spec?.materialId === material.id ? spec.name : material.label;
    } else if (cls.entity === "IfcCovering" && cls.predefinedType === "INSULATION") {
      materialName = resolveElementMaterial(model, el)?.name;
    } else if (el.kind === "column" || el.kind === "beam" || (el.kind === "component" && SOLID_COMPONENTS.has(el.category))) {
      const materialId = elementTypeValue(els, el, MATERIAL_ID_KEY);
      if (el.kind === "column" && el.material !== "unspecified") materialName = el.material;
      else if (typeof materialId === "string" && materialId.trim()) materialName = materialOf(materialId)?.name ?? materialId;
    }
    attachSets(product.ref, product.guid, el.id, bag, cls.entity);
    // Its material layers (a wall's, slab's or roof's): the IFC4 architecture profile writes no materials.
    // A wall's or slab's thickness, or an add-on kind's stated one (a roof's).
    const layerThickness = el.kind === "wall" || el.kind === "slab" ? el.thickness : el.kind === "ceiling" ? null : numberField(el, "thicknessMm");
    const layers = layerThickness !== null && schema !== IFC4_ARCHITECTURE_SCHEMA ? layerSetOf(els, el) : null;
    if (layers && layerThickness !== null) {
      const fromIfc = "provenance" in el && typeof el.provenance?.ifcGlobalId === "string";
      layerWriter.add(product.ref, layers, layerThickness, layerPlace, fromIfc);
    }
    // An element all of one of the model's own materials names it, with its colour.
    const solid = el.kind === "wall" || el.kind === "slab" || layerThickness !== null || el.kind === "beam" || el.kind === "column" || (el.kind === "component" && SOLID_COMPONENTS.has(el.category));
    // A column's stated structural material (steel, concrete) is what other programs and the checks read: it stays.
    const stated = el.kind === "column" && el.material !== "unspecified";
    const plain = !layers && solid && !stated && schema !== IFC4_ARCHITECTURE_SCHEMA ? elementTypeValue(els, el, MATERIAL_ID_KEY) : undefined;
    const whole = ownMaterial(plain);
    if (whole) materialName = undefined;
    // An add-on's material goes out by name, as a model with that add-on finds it again.
    else if (materialName === undefined && typeof plain === "string" && plain.trim()) materialName = materialOf(plain)?.name ?? plain;
    // Nothing below can throw: an element that fails above is in no list, so leaving it out leaves no trace of it.
    const typical = typicalOfGroup(els, el.groupId);
    const groupName = ifcOrganizationProperties(model, el)?.group.name;
    // A hole is never contained in a storey: it is in the building through what it voids.
    if (holeProducts.has(el.id)) {
      // Nothing to contain.
    } else if (typical) {
      const t = typicalMembers.get(typical.groupId) ?? { levelId, items: [] };
      t.items.push(product.ref);
      typicalMembers.set(typical.groupId, t);
    } else containIn(levelId, planned ? spaceHint : hostSpace, product.ref);
    if (groupName) push(groupMembers, groupName, product.ref);
    if (whole) styledMaterials.add(product.ref, whole);
    else if (materialName) push(materialMembers, materialName, product.ref);
    // The covering shares the same IFC material table as the product it covers.
    for (const c of coverings) if (c.material) push(materialMembers, c.material, c.ref);
  };
  const productKinds = new Map<string, boolean>();
  for (const el of elements) {
    if (STRUCTURE_KINDS.has(el.kind)) continue;
    if (el.kind === "grid") {
      grids.push(el);
      continue;
    }
    let written = productKinds.get(el.kind);
    if (written === undefined) productKinds.set(el.kind, (written = isProductKind(el.kind)));
    if (!written || (el.kind === "ceiling" && isOpenToStructure(el))) {
      skipped[el.kind] = (skipped[el.kind] ?? 0) + 1;
      continue;
    }
    const from = g.size;
    if (guarded(el, writeBuildingElement)) continue;
    // Take back what its writer had registered: the product, its missing-class count, a type it made or joined.
    const product = products.get(el.id);
    if (product) {
      products.delete(el.id);
      const n = product.missingClass === null ? 0 : (missingProxyClasses.get(product.missingClass) ?? 0);
      if (product.missingClass !== null && n > 1) missingProxyClasses.set(product.missingClass, n - 1);
      else if (product.missingClass !== null) missingProxyClasses.delete(product.missingClass);
    }
    for (const [key, t] of typeObjects) {
      if (t.ref.ref > from) typeObjects.delete(key);
      else while ((t.members[t.members.length - 1]?.ref ?? 0) > from) t.members.pop();
    }
  }

  for (const [name, members] of materialMembers) {
    g.add("IFCRELASSOCIATESMATERIAL", [str(guids.rel("IfcRelAssociatesMaterial", [name])), $, $, $, list(members), materialRef(name)]);
  }
  styledMaterials.finish((id) => guids.rel("IfcRelAssociatesMaterial", ["material", id]));
  layerWriter.finish((key) => guids.rel("IfcRelAssociatesMaterial", ["layers", key]));
  const { side, shape: shaped, thickness: unequal } = layerWriter.unplaced;
  if (side + shaped + unequal > 0) {
    const why = [
      side > 0 ? `${side} wall${side === 1 ? " has" : "s have"} no exterior side set` : null,
      shaped > 0 ? `${shaped} ${shaped === 1 ? "is" : "are"} sloped or not one flat body` : null,
      unequal > 0 ? `${unequal} ${unequal === 1 ? "has layers that don't" : "have layers that don't"} add up to ${unequal === 1 ? "its" : "their"} thickness` : null,
    ].filter((w): w is string => w !== null);
    warn(`Material layers of ${side + shaped + unequal} wall${side + shaped + unequal === 1 ? "" : "s"}, slabs or roofs from an IFC file are in this one without saying which face each layer is on (${why.join("; ")}), so they read back without their layers.`);
  }

  for (const [, t] of [...typeObjects].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (t.members.length === 0) continue;
    g.add("IFCRELDEFINESBYTYPE", [str(guids.rel("IfcRelDefinesByType", [t.guid])), $, $, $, list(t.members), t.ref]);
  }

  // ---------------------------------------------------------------- relationships (`kernel.ifc_relation`)
  // Openings between hosts and their doors, a roof's slab part, a stair's flight: synthetic objects and the relationships the rows ask for.
  const synthetic = new Map<string, { readonly ref: StepRef; readonly guid: string }>();
  const endOf = (key: IfcRelationEndpoint): { readonly ref: StepRef; readonly guid: string } | null =>
    typeof key === "string" ? products.get(key) ?? synthetic.get(key) ?? null : synthetic.get(key.synthetic) ?? null;
  const relationRef = (entity: string, a: { readonly guid: string }, b: { readonly guid: string }): StepValue => str(guids.rel(entity, [a.guid, b.guid]));
  const writeRelations = (el: BimElement): void => {
    const owner = products.get(el.id);
    let bodyPart: StepRef | undefined;
    for (const row of ifcRelationRowsFor(el.kind)) {
      let out: ReturnType<typeof row.relations>;
      try {
        out = row.relations(el, els);
      } catch (err) {
        console.error("[bim-ifc] an IFC relation row failed; its relationships are left out", { row: row.id, elementId: el.id, err });
        warn(`${el.id}: the ${row.label} relationships couldn't be written`);
        continue;
      }
      for (const o of out.objects) {
        if (synthetic.has(o.key)) continue;
        // The record already went out as this opening element: the relations name it.
        if (o.entity === "IfcOpeningElement" && owner && holeProducts.has(el.id)) {
          synthetic.set(o.key, { ref: owner.ref, guid: owner.guid });
          continue;
        }
        const guid = guids.derived(`synthetic:${o.key}`);
        const members = predefinedTypes(o.entity);
        const tail = ownAttributes(o.entity).map((a): StepValue => {
          if (a === "PredefinedType") return o.predefinedType && members.has(o.predefinedType) ? en(o.predefinedType) : $;
          const v = o.attributes?.[a];
          if (v === undefined || !Number.isFinite(v)) return $;
          return a.startsWith("NumberOf") ? int(Math.round(v)) : real(v);
        });
        const placement = owner?.placement ? geo.placement(owner.placement, o.placement ? geo.turned(o.placement.positionMm, o.placement.rotationDeg ?? 0) : geo.axis({ x: 0, y: 0, z: 0 })) : null;
        // An opening element is the hole itself: without a body a viewer leaves its host uncut.
        const isVoid = o.entity === "IfcOpeningElement";
        const voidBox = isVoid && placement ? voidBoxes.get(el.id) : undefined;
        const body = voidBox ? geo.box(voidBox.min, voidBox.max) : null;
        if (isVoid && !body) warn(`${el.id}: the model has no size for the hole it cuts, so its host is not cut there in the file. Check its width, its height and the thickness of what it is in, then export again`);
        const ref = g.add(o.entity.toUpperCase(), [str(guid), $, opt(o.name), $, $, placement ?? $, body ?? $, $, ...tail]);
        if (o.useOwnerBody && owner?.body) {
          const aggregates = out.relations.some((r) => r.entity === "IfcRelAggregates" && r.relating === el.id &&
            r.related.some((end) => typeof end === "string" ? end === o.key && !products.has(end) : end.synthetic === o.key));
          if (!aggregates || !placement || o.placement || isVoid || bodyPart) throw new Error("A single aggregated part at its owner's origin can carry its body");
          bodyPart = ref;
        }
        synthetic.set(o.key, { ref, guid });
        tally(o.entity);
      }
      for (const r of out.relations) {
        const relating = endOf(r.relating);
        const related = r.related.map(endOf).filter((x): x is { readonly ref: StepRef; readonly guid: string } => x !== null);
        if (!relating || related.length === 0) {
          warn(`${el.id}: a ${r.entity} names something not in the file`);
          continue;
        }
        if (r.entity === "IfcRelVoidsElement" || r.entity === "IfcRelFillsElement") {
          for (const x of related) g.add(r.entity.toUpperCase(), [relationRef(r.entity, relating, x), $, $, $, relating.ref, x.ref]);
        } else if (r.entity === "IfcRelAggregates") {
          aggregate(relating.ref, relating.guid, related.map((x) => x.ref));
        } else if (r.entity === "IfcRelSpaceBoundary") {
          for (const x of related) g.add("IFCRELSPACEBOUNDARY", [relationRef(r.entity, relating, x), $, $, $, relating.ref, x.ref, $, en(r.physicalOrVirtual ?? "NOTDEFINED"), en(r.internalOrExternal ?? "NOTDEFINED")]);
        } else warn(`${el.id}: ${r.entity} from a relation row isn't written by this exporter`);
        tally(r.entity);
      }
    }
    // Move only after the entire relationship pass succeeded. A rejected row leaves the original body intact.
    if (bodyPart && owner) g.moveReference(owner.ref, bodyPart, 6);
  };
  for (const el of elements) {
    if (leftOut.has(el.id) || ifcRelationRowsFor(el.kind).length === 0) continue;
    const from = g.size;
    if (guarded(el, writeRelations, "has its relationships")) continue;
    for (const [key, made] of synthetic) if (made.ref.ref > from) synthetic.delete(key);
  }

  // ---------------------------------------------------------------- space boundaries (2nd level, from each bounded space's facts)
  // One relationship per edge of the room. The GlobalId comes from the room and the bounding element; where one element
  // bounds the room on several edges, the first (see `placeAmongStretches`) keeps that id, the one a room that meets each
  // wall once has always had, and each later edge adds its place. Each edge is written on its own, so one that can't be
  // written leaves the others in the file.
  const writeBoundaries = (sp: Space): void => {
    const bounds = sp.bounds;
    const space = spaceRefs.get(sp.id);
    if (bounds.kind !== "bounded" || !space) return;
    const edges: (() => void)[] = [];
    const plan = (): void => {
      const facts = spaceBoundaryFacts(model, sp.id);
      if (!Array.isArray(facts)) return;
      // The facts are the stored edges whose element is still in the model, in the same order.
      const stored = bounds.boundary.filter((b) => model.elements[b.elementId] !== undefined);
      const matched = stored.length === facts.length && stored.every((b, i) => b.elementId === facts[i]?.elementId);
      // The line a bounding element is drawn on: the kernel's line for a wall or any kind with joins, else its own two ends (a separation line).
      const lineOf = (elementId: string): Edge | null => {
        const el = model.elements[elementId];
        if (!el) return null;
        const line = hostLineOf(el, els);
        if (line) return line;
        const start = pointOf(Reflect.get(el, "start"));
        const end = pointOf(Reflect.get(el, "end"));
        return start && end ? { start, end } : null;
      };
      const place = placeAmongStretches(facts.map((f) => f.elementId), matched ? stored : [], lineOf);
      facts.forEach((f, i) => {
        const element = products.get(f.elementId);
        if (!element) return;
        const n = place[i] ?? 0;
        const side = f.otherSide.kind === "space" ? "INTERNAL" : f.otherSide.kind === "outside" ? "EXTERNAL" : "NOTDEFINED";
        edges.push(() => {
          const guid = guids.rel("IfcRelSpaceBoundary", n === 0 ? [space.guid, element.guid] : [space.guid, element.guid, `edge:${n + 1}`]);
          g.add("IFCRELSPACEBOUNDARY", [str(guid), $, $, $, space.ref, element.ref, $, en(f.virtual ? "VIRTUAL" : "PHYSICAL"), en(side)]);
          tally("IfcRelSpaceBoundary");
        });
      });
    };
    if (!guarded(sp, plan, "has its boundaries")) return;
    for (const write of edges) guarded(sp, write, "has one of its boundaries");
  };
  for (const sp of spaces) if (spaceRefs.has(sp.id)) writeBoundaries(sp);

  // ---------------------------------------------------------------- grids: one IfcGrid, U and V axes with their tags
  if (grids.length > 0) {
    const point = (p: { readonly x: number; readonly y: number }): StepRef => g.add("IFCCARTESIANPOINT", [list([real(p.x), real(p.y)])]);
    const axis = (gl: GridLine): StepRef => g.add("IFCGRIDAXIS", [str255(gl.label.trim() || gl.id), g.add("IFCPOLYLINE", [list([point(gl.start), point(gl.end)])]), bool(true)]);
    // Validate each grid line under `guarded` so a malformed one is left out with a warning before sorting axes.
    const soundGrids: GridLine[] = [];
    for (const gl of grids) {
      guarded(gl, (line) => {
        real(line.start.x);
        real(line.start.y);
        real(line.end.x);
        real(line.end.y);
        str255(line.label.trim() || line.id);
        soundGrids.push(line);
      });
    }
    const sorted = sortGridAxes(soundGrids);
    for (const gl of sorted.noLength) warn(`${gl.id}: this grid line starts and ends at the same point, so it is left out of the file`);
    const lowest = levels[0]?.id ?? null;
    if (sorted.u.length > 0 && sorted.v.length > 0) {
      const u = sorted.u.map(axis);
      const v = sorted.v.map(axis);
      const guid = guids.derived("grid");
      const ref = g.add("IFCGRID", [str(guid), $, str("Grid"), $, $, geo.placement(frameOf(lowest), geo.axis({ x: 0, y: 0, z: 0 })), $, list(u), list(v), $, en(sorted.rectangular ? "RECTANGULAR" : "IRREGULAR")]);
      byEntity.IfcGrid = (byEntity.IfcGrid ?? 0) + 1;
      byEntity.IfcGridAxis = (byEntity.IfcGridAxis ?? 0) + u.length + v.length;
      containIn(lowest, null, ref);
    } else {
      // IfcGrid.UAxes and VAxes are LIST [1:?]: lines that all run one way can't be an IfcGrid. Each is kept as a named line instead.
      const oneWay = [...sorted.u, ...sorted.v];
      const written: GridLine[] = [];
      for (const gl of oneWay) {
        guarded(gl, (line) => {
          const curve = g.add("IFCPOLYLINE", [list([point(line.start), point(line.end)])]);
          const shape = g.add("IFCPRODUCTDEFINITIONSHAPE", [$, $, list([g.add("IFCSHAPEREPRESENTATION", [context, str("Annotation"), str("Curve2D"), list([curve])])])]);
          const ref = g.add("IFCANNOTATION", [str(guids.record(line)), $, str255(`Grid ${line.label.trim() || line.id}`), $, str("Grid line"), geo.placement(frameOf(lowest), geo.axis({ x: 0, y: 0, z: 0 })), shape, en("USERDEFINED")]);
          tally("IfcAnnotation");
          containIn(lowest, null, ref);
          written.push(line);
        });
      }
      if (written.length === 1) warn(`${written[0]?.id}: it is the only grid line, and an IFC grid needs lines in two directions, so it is written as a named reference line (IfcAnnotation). Add a grid line across it to export a grid`);
      else if (written.length > 1) warn(`The ${written.length} grid lines all run the same way, and an IFC grid needs lines in two directions, so they are written as named reference lines (IfcAnnotation) with their labels. Add a grid line across them to export a grid`);
    }
  }

  // ---------------------------------------------------------------- typicals as assemblies
  const writeTypical = (groupId: string, t: { readonly levelId: string | null; readonly items: StepRef[] }): void => {
    const ref = typicalOfGroup(els, groupId);
    if (!ref) return;
    const { spec } = ref;
    const frame = frameOf(t.levelId);
    const typeGuid = guids.derived(`typical-type:${groupId}`);
    const assemblyType = g.add("IFCELEMENTASSEMBLYTYPE", [str(typeGuid), $, str255(spec.label), $, $, $, $, $, $, en("NOTDEFINED")]);
    counts.types++;
    const instances: StepRef[] = [];
    const originalGuid = guids.derived(`typical:${groupId}`);
    const original = g.add("IFCELEMENTASSEMBLY", [str(originalGuid), $, str255(`${spec.label} ${spec.mark}`), $, str255(spec.label), geo.placement(frame, geo.axis({ x: 0, y: 0, z: 0 })), $, str255(spec.mark), $, $]);
    aggregate(original, originalGuid, t.items);
    instances.push(original);
    const bagOf = (mark: string, copyOf: string | null) => {
      const bag = new PropertyBag();
      bag.set("MutinyBIM_Typical", { kind: "text", name: "Mark", value: mark });
      bag.set("MutinyBIM_Typical", { kind: "text", name: "Typical", value: spec.label });
      if (copyOf) bag.set("MutinyBIM_Typical", { kind: "text", name: "CopyOf", value: copyOf });
      return bag;
    };
    attachSets(original, originalGuid, `typical:${groupId}`, bagOf(spec.mark, null));
    for (const copy of [...spec.copies].sort(byId)) {
      const a = (copy.rotationDeg * Math.PI) / 180;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const b = spec.basePoint;
      const origin = { x: b.x + copy.offset.x - (c * b.x - s * b.y), y: b.y + copy.offset.y - (s * b.x + c * b.y), z: 0 };
      const guid = guids.derived(`typical:${groupId}:copy:${copy.id}`);
      const inst = g.add("IFCELEMENTASSEMBLY", [str(guid), $, str255(`${spec.label} ${copy.mark}`), $, str255(spec.label), geo.placement(frame, geo.turned(origin, copy.rotationDeg)), $, str255(copy.mark), $, $]);
      attachSets(inst, guid, `typical:${groupId}:copy:${copy.id}`, bagOf(copy.mark, spec.mark));
      instances.push(inst);
    }
    g.add("IFCRELDEFINESBYTYPE", [str(guids.rel("IfcRelDefinesByType", [typeGuid])), $, $, $, list(instances), assemblyType]);
    counts.assemblies += instances.length;
    for (const inst of instances) containIn(t.levelId, null, inst);
  };
  for (const [groupId, t] of [...typicalMembers].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const record = els[groupId];
    if (!record) continue;
    // Its members are in the file already: without their assembly they stand on their level like any other element.
    if (!guarded(record, () => writeTypical(groupId, t), "has its assembly and copies")) for (const item of t.items) containIn(t.levelId, null, item);
  }

  // ---------------------------------------------------------------- ports and connections
  // Every port's ObjectPlacement is relative to its host's own placement. Location is where the port is; local z (Axis)
  // points out of the host through the port, along the connection; local x (RefDirection) is square to it
  // (GeometryWriter.facing). Two joined ports sit at one point and face opposite ways. A planned part has no placement,
  // so its ports have none.
  const ports = new Map<string, { readonly ref: StepRef; readonly guid: string }>();
  const nests = new Map<string, { readonly host: Product; readonly items: StepRef[] }>();
  // IFC can collapse distinct services into one port type. Keep the registry id
  // only for those collisions, independent of the display name or discipline.
  const byPortType = new Map<string, string[]>();
  for (const row of services.rows) {
    if (!row.asSystem || row.routeProfile || row.connector === "none" || row.ifc.system !== "IfcDistributionSystem" || !predefinedTypes("IfcDistributionSystem").has(row.ifc.predefinedType)) continue;
    const key = JSON.stringify([row.connector, row.ifc.predefinedType]);
    const ids = byPortType.get(key) ?? [];
    ids.push(row.id);
    byPortType.set(key, ids);
  }
  const sharedPortKinds = new Set([...byPortType.values()].filter((ids) => ids.length > 1).flat());
  // Size and flow go in the IFC 4.3 standard port sets, by the port's kind. Ports with the same values share one set.
  const portSets = new Map<string, { readonly ref: StepRef; readonly guid: string; readonly ports: StepRef[] }>();
  const sharePortSet = (port: StepRef, setName: string, props: readonly PropertyInput[]) => {
    if (props.length === 0) return;
    // To a millionth, so 3 in computed two ways (76.2 and 76.19999999999999) is one size.
    const key = `${setName}|${props.map((p) => `${p.name}=${p.kind === "number" ? Math.round(p.value * 1e6) / 1e6 : p.kind === "enum" ? p.values.join("+") : String(p.value)}`).join("|")}`;
    let shared = portSets.get(key);
    if (!shared) {
      const bag = new PropertyBag();
      for (const p of props) bag.set(setName, p);
      const guid = guids.derived(`port-set:${key}`);
      const written = writeSets(g, units, bag, () => guid)[0];
      if (!written) return;
      portSets.set(key, (shared = { ref: written.ref, guid, ports: [] }));
      counts.propertySets++;
    }
    shared.ports.push(port);
  };
  const describePort = (port: StepRef, kind: string | undefined, facts: PortFacts) => {
    const props: PropertyInput[] = [];
    const length = (name: string, value: number | undefined, measure: "IFCPOSITIVELENGTHMEASURE" | "IFCNONNEGATIVELENGTHMEASURE") => {
      if (value !== undefined && value > 0) props.push({ kind: "number", name, value: Math.round(value * 1e6) / 1e6, unit: "mm", measure });
    };
    // A design value the standard set defines as a bounded value: written as its set point.
    const design = (name: string, value: number | undefined, unit: string) => {
      if (value !== undefined && value > 0) props.push({ kind: "number", name, value, unit, bounded: true });
    };
    let setName: string;
    if (kind === "DUCT") {
      setName = "Pset_DistributionPortTypeDuct";
      // NominalWidth is the width, or the diameter of a round opening; NominalHeight is for an opening with flat sides only.
      length("NominalWidth", facts.width ?? facts.diameter, "IFCNONNEGATIVELENGTHMEASURE");
      length("NominalHeight", facts.height, "IFCPOSITIVELENGTHMEASURE");
      design("VolumetricFlowRate", facts.flow, "cfm");
    } else if (kind === "PIPE") {
      setName = "Pset_DistributionPortTypePipe";
      length("NominalDiameter", facts.diameter, "IFCPOSITIVELENGTHMEASURE");
      design("VolumetricFlowRate", facts.flow, "gpm");
    } else if (kind === "CABLE") {
      setName = "Pset_DistributionPortTypeCable";
      design("Voltage", facts.voltage, "V");
      // Its poles, as the line conductors it takes (L1, L2, L3): without them a 2-pole 208 V or a 3-phase 480 V load
      // comes back as a 1-pole one, and no panel can serve it. Left out when the connector doesn't say.
      const poles = facts.poles;
      if (poles !== undefined && Number.isInteger(poles) && poles >= 1 && poles <= POLE_CONDUCTORS.length) {
        props.push({ kind: "enum", name: "ConductorFunction", values: POLE_CONDUCTORS.slice(0, poles) });
      }
    } else return;
    sharePortSet(port, setName, props);
  };
  const writePort = (
    hostId: string,
    portId: string,
    name: string,
    flow: string | undefined,
    domain: string | undefined,
    systemKind: string | undefined,
    placement: StepRef | null,
    facts: PortFacts,
    objectType?: string,
  ): StepRef | null => {
    const host = products.get(hostId);
    if (!host) return null;
    const key = `${hostId}|${portId}`;
    if (ports.has(key)) return ports.get(key)?.ref ?? null;
    const guid = guids.derived(`port:${key}`);
    const sys = systemKind ? services.byId.get(systemKind)?.ifc : undefined;
    const sysType = sys && sys.system === "IfcDistributionSystem" && predefinedTypes("IfcDistributionSystem").has(sys.predefinedType) ? en(sys.predefinedType) : $;
    const kind = PORT_DOMAIN[domain ?? ""];
    const ref = g.add("IFCDISTRIBUTIONPORT", [str(guid), $, str255(name), $, objectType ? str(objectType) : $, placement ?? $, $, en(FLOW_DIRECTION[flow ?? ""] ?? "NOTDEFINED"), en(kind ?? "NOTDEFINED"), sysType]);
    ports.set(key, { ref, guid });
    const n = nests.get(hostId) ?? { host, items: [] };
    n.items.push(ref);
    nests.set(hostId, n);
    counts.ports++;
    describePort(ref, kind, facts);
    return ref;
  };
  const systemKindOf = (systemId: string): string | undefined => {
    const s = els[systemId];
    return s?.kind === "mep_system" ? s.systemKind : undefined;
  };
  // A branch fitting (tap, tee, wye) sits on a trunk that stays one piece. The trunk gets a port where the branch
  // leaves it, facing the branch, and the fitting a port at its own point that faces into the trunk; the two are
  // joined like any other pair. Found before the ports are written, so a trunk's branch ports follow its two ends.
  const branchesOn = new Map<string, Array<{ readonly fitting: RunFitting; readonly at: Vec3; readonly outward: Vec3 }>>();
  const trunkOf = new Map<string, { readonly trunkId: string; readonly at: Vec3; readonly outward: Vec3; readonly along: Vec3 }>();
  for (const el of elements) {
    if (el.kind !== "run_fitting" || !el.host || el.ports.length === 0 || !products.has(el.id)) continue;
    const trunk = els[el.host.segmentId];
    if (trunk?.kind !== "run_segment" || !products.has(trunk.id)) {
      warn(`${el.id}: the run it branches from is not in the file, so the file does not say where on that run it sits`);
      continue;
    }
    const where = hostedPoints(trunk, el.host.s, el.host.side, el.host.dir, el.host.face, el.host.t, undefined, el.host);
    push(branchesOn, trunk.id, { fitting: el, at: where.onAxis, outward: where.outward });
    // In the fitting's own coordinates when it is on the trunk's level; otherwise at the fitting's point.
    trunkOf.set(el.id, { trunkId: trunk.id, at: el.levelId === trunk.levelId ? where.onAxis : el.position, outward: where.outward, along: { x: trunk.end.x - trunk.start.x, y: trunk.end.y - trunk.start.y, z: trunk.end.z - trunk.start.z } });
  }
  // An inline item (a valve, a cleanout, a drip leg) sits on a pipe that stays one piece through it, and the kernel
  // stores no ports on it. It has a face at each end of its laying length along the pipe: the item gets a port there
  // facing out along the pipe, and the pipe a port at the same point facing into the item; each pair is joined.
  type InlineFace = { readonly at: Vec3; readonly out: Vec3 };
  const inlineOn = new Map<string, Array<{ readonly fitting: RunFitting; readonly faces: readonly [InlineFace, InlineFace] }>>();
  const inlineOf = new Map<string, { readonly runId: string; readonly faces: readonly [InlineFace, InlineFace] }>();
  for (const el of elements) {
    if (el.kind !== "run_fitting" || el.fittingType !== "accessory" || !el.host || el.ports.length > 0 || !products.has(el.id)) continue;
    const run = els[el.host.segmentId];
    if (run?.kind !== "run_segment" || !products.has(run.id)) {
      warn(`${el.id}: the run it sits on is not in the file, so the file does not say where on that run it sits`);
      continue;
    }
    let length: number | undefined;
    try {
      length = fittingBody(els, el).lengthMm;
    } catch (err) {
      console.error("[bim-ifc] inline item geometry did not resolve; written without ports", { fittingId: el.id, err });
    }
    const span = Math.hypot(run.end.x - run.start.x, run.end.y - run.start.y, run.end.z - run.start.z);
    if (!(length !== undefined && length > 0 && span > 0)) {
      warn(`${el.id}: its length along the run it sits on is not known, so it has no ports and is not joined to that run in the file. Check its family, then export again`);
      continue;
    }
    const u = { x: (run.end.x - run.start.x) / span, y: (run.end.y - run.start.y) / span, z: (run.end.z - run.start.z) / span };
    const back = { x: -u.x, y: -u.y, z: -u.z };
    const centre = hostedPoints(run, el.host.s, el.host.side).onAxis;
    const face = (k: number): Vec3 => ({ x: centre.x + k * u.x * (length / 2), y: centre.y + k * u.y * (length / 2), z: centre.z + k * u.z * (length / 2) });
    // The run's side: at each face, facing into the item. The item's side: the same points, facing out of it.
    push(inlineOn, run.id, { fitting: el, faces: [{ at: face(-1), out: u }, { at: face(1), out: back }] });
    // In the item's own coordinates when it is on the run's level; otherwise about the item's own point.
    const origin = el.levelId === run.levelId ? el.position : centre;
    const local = (p: Vec3): Vec3 => ({ x: p.x - origin.x, y: p.y - origin.y, z: p.z - origin.z });
    inlineOf.set(el.id, { runId: run.id, faces: [{ at: local(face(-1)), out: back }, { at: local(face(1)), out: u }] });
  }
  const INLINE_ENDS = ["start", "end"] as const;
  const connections: Array<readonly [string, string]> = [];
  const writePorts = (el: BimElement): void => {
    const host = products.get(el.id);
    if (!host) return;
    if (el.kind === "part") {
      const type = partTypeOf(el);
      if (!type) return;
      for (const c of resolveConnectors(type.definition, el.values)) {
        const def = type.definition.connectors.find((d) => d.id === c.id);
        // In the part's own frame, as the part is mounted; the part's placement carries its position and plan rotation.
        const [x, y, z] = mountPoint(el.mount, c.position);
        const [dx, dy, dz] = mountPoint(el.mount, c.direction);
        const across = def?.widthAxis ? mountPoint(el.mount, def.widthAxis) : null;
        const placement = host.placement ? geo.placement(host.placement, geo.facing({ x, y, z }, { x: dx, y: dy, z: dz }, across ? { x: across[0], y: across[1], z: across[2] } : undefined)) : null;
        const facts: PortFacts = c.shape === "rect" ? { width: c.width, height: c.height, flow: c.flow, voltage: c.voltage, poles: c.poles } : { diameter: c.diameter, flow: c.flow, voltage: c.voltage, poles: c.poles };
        const port = writePort(el.id, c.id, c.label, def?.flowDirection, c.domain, c.systemKind, placement, facts);
        // Keep the standard single Voltage. Discrete nameplate ratings belong only to this port,
        // never the shared cable set reused by other connectors with the same voltage and poles.
        if (!port) continue;
        const props: PropertyInput[] = [];
        if (sharedPortKinds.has(c.systemKind) && services.byId.get(c.systemKind)?.connector === c.domain) {
          props.push({ kind: "text", name: CONNECTOR_KIND, value: c.systemKind });
        }
        const ratings = c.values?.[RATED_VOLTAGES];
        if (c.domain === "electrical" && typeof ratings === "string" && ratings.trim()) {
          props.push({ kind: "text", name: RATED_VOLTAGES, value: ratings });
        }
        sharePortSet(port, CONNECTOR_SET, props);
      }
      for (const [connector, link] of Object.entries(el.links ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))) connections.push([`${el.id}|${connector}`, `${link.elementId}|${link.port}`]);
    } else if (el.kind === "run_segment") {
      const sk = systemKindOf(el.systemId);
      const domain = el.domain === "profile" ? (services.byId.get(sk ?? "")?.routeProfile === "open" ? "conduit" : "electrical") : el.domain;
      // A segment's placement is its level's frame, so its ports are at the run's own coordinates. Each end faces away from
      // the other; a flex end faces along its curve there.
      const at = (p: Vec3, out: Vec3, across?: Vec3) => (host.placement ? geo.placement(host.placement, geo.facing(p, out, across)) : null);
      const along = { x: el.end.x - el.start.x, y: el.end.y - el.start.y, z: el.end.z - el.start.z };
      const across = needsWidthAxis(el.size, along) ? segmentWidthAxis(els, el) : undefined;
      const out = el.flex ? flexEnds(el) : { start: { x: -along.x, y: -along.y, z: -along.z }, end: along };
      // What a duct carries is a volume of air. A pipe's number is a flow rate only where its stored flow counts gallons
      // per minute; fixture units and a gas load are no flow rate, so they go on the pipe itself (`PIPE_LOADS`).
      const flowRate = el.domain === "duct" || (el.domain === "pipe" && pipeFlowUnitOf(sk, services) === "GPM");
      const facts: PortFacts = flowRate ? { ...sizeFacts(el.size), flow: el.flow } : sizeFacts(el.size);
      const bounds = segmentEnds.get(el.id) ?? el;
      writePort(el.id, "start", "Start", undefined, domain, sk, at(bounds.start, out.start, across), facts);
      writePort(el.id, "end", "End", undefined, domain, sk, at(bounds.end, out.end, across), facts);
      const ends: Array<readonly ["start" | "end", PortRef | undefined]> = [
        ["start", el.links.start],
        ["end", el.links.end],
      ];
      for (const [end, link] of ends) if (link) connections.push([`${el.id}|${end}`, `${link.elementId}|${link.port}`]);
      const branches = [...(branchesOn.get(el.id) ?? [])].sort((a, b) => (a.fitting.host?.s ?? 0) - (b.fitting.host?.s ?? 0) || byId(a.fitting, b.fitting));
      for (const b of branches) {
        const size = b.fitting.ports[0]?.size;
        writePort(el.id, `branch|${b.fitting.id}`, "Branch", undefined, el.domain, sk, at(b.at, b.outward, needsWidthAxis(size, b.outward) ? along : undefined), size ? sizeFacts(size) : {}, TRUNK_BRANCH_PORT);
      }
      const inline = [...(inlineOn.get(el.id) ?? [])].sort((a, b) => (a.fitting.host?.s ?? 0) - (b.fitting.host?.s ?? 0) || byId(a.fitting, b.fitting));
      for (const item of inline) {
        INLINE_ENDS.forEach((end, i) => {
          const f = item.faces[i];
          if (f) writePort(el.id, `inline|${item.fitting.id}|${end}`, "Inline", undefined, el.domain, sk, at(f.at, f.out), sizeFacts(el.size), INLINE_PORT);
        });
      }
    } else if (el.kind === "run_fitting") {
      const sk = systemKindOf(el.systemId);
      const domain = el.domain === "profile" ? (services.byId.get(sk ?? "")?.routeProfile === "open" ? "conduit" : "electrical") : el.domain;
      // A fitting's placement is at its own point, unturned, so a port's place is its offset from that point.
      const local = (p: Vec3): Vec3 => ({ x: p.x - el.position.x, y: p.y - el.position.y, z: p.z - el.position.z });
      const trunk = trunkOf.get(el.id);
      const widthAt = (port: RunFitting["ports"][number]): Vec3 | undefined => fittingWidthAt(els, el, port, trunk?.along);
      const faces = fittingFaces.get(el.id);
      for (const port of [...el.ports].sort(byId)) {
        const face = faces?.[port.id];
        writePort(el.id, port.id, port.id, undefined, domain, sk, host.placement ? geo.placement(host.placement,
          geo.facing(local(face?.center ?? port.position), face?.normal ?? port.direction, widthAt(port))) : null, port.size ? sizeFacts(port.size) : {});
        if (port.link) connections.push([`${el.id}|${port.id}`, `${port.link.elementId}|${port.link.port}`]);
      }
      if (trunk) {
        const size = el.ports[0]?.size;
        const into = { x: -trunk.outward.x, y: -trunk.outward.y, z: -trunk.outward.z };
        writePort(el.id, `trunk|${trunk.trunkId}`, "Trunk", undefined, el.domain, sk, host.placement ? geo.placement(host.placement, geo.facing(local(trunk.at), into, needsWidthAxis(size, into) ? trunk.along : undefined)) : null, size ? sizeFacts(size) : {}, FITTING_TRUNK_PORT);
        connections.push([`${trunk.trunkId}|branch|${el.id}`, `${el.id}|trunk|${trunk.trunkId}`]);
      }
      const inline = inlineOf.get(el.id);
      const run = inline ? els[inline.runId] : undefined;
      if (inline && run?.kind === "run_segment") {
        // Named for the end of the run each face looks toward; the size is the run's, as the item is sized to it.
        INLINE_ENDS.forEach((end, i) => {
          const f = inline.faces[i];
          if (!f) return;
          writePort(el.id, `run|${end}`, end === "start" ? "Start" : "End", undefined, el.domain, sk, host.placement ? geo.placement(host.placement, geo.facing(f.at, f.out)) : null, sizeFacts(run.size), INLINE_PORT);
          connections.push([`${el.id}|run|${end}`, `${run.id}|inline|${el.id}|${end}`]);
        });
      }
    }
  };
  for (const el of elements) {
    if ((el.kind !== "part" && el.kind !== "run_segment" && el.kind !== "run_fitting") || !products.has(el.id)) continue;
    const from = g.size;
    const linked = connections.length;
    if (guarded(el, writePorts, "has its ports")) continue;
    connections.length = linked;
    nests.delete(el.id);
    for (const [key, port] of ports) if (port.ref.ref > from) ports.delete(key);
    for (const [key, set] of portSets) {
      if (set.ref.ref > from) {
        portSets.delete(key);
        continue;
      }
      let keep = 0;
      for (const p of set.ports) if (p.ref <= from) set.ports[keep++] = p;
      set.ports.length = keep;
      if (set.ports.length === 0) portSets.delete(key);
    }
  }
  const seenPairs = new Set<string>();
  for (const [a, b] of connections) {
    const [first, second] = a < b ? [a, b] : [b, a];
    const pairKey = `${first}~${second}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);
    const pa = ports.get(first);
    const pb = ports.get(second);
    if (!pa || !pb) continue;
    g.add("IFCRELCONNECTSPORTS", [str(guids.rel("IfcRelConnectsPorts", [pa.guid, pb.guid])), $, $, $, pa.ref, pb.ref, $]);
  }
  for (const set of portSets.values()) g.add("IFCRELDEFINESBYPROPERTIES", [str(guids.rel("IfcRelDefinesByProperties", [set.guid])), $, $, $, list(set.ports), set.ref]);

  // Load points: a port for what is connected where no fixture is modelled.
  const writeLoadPoint = (lp: LoadPointElement): void => {
    const anchor = loadAnchorOf(lp);
    const hostId = lp.attachedPartId && products.has(lp.attachedPartId) ? lp.attachedPartId : anchor.kind === "run_end" && products.has(anchor.hostId) ? anchor.hostId : anchor.kind === "part" && products.has(anchor.partId) ? anchor.partId : null;
    const name = lp.mark ?? (lp.connectionType || lp.id);
    const guid = guids.record(lp);
    const service = lp.service ? services.byId.get(lp.service) : undefined;
    const carried = service?.carriedBy ? services.byId.get(service.carriedBy) : service;
    const sysType = carried?.ifc.system === "IfcDistributionSystem" && predefinedTypes("IfcDistributionSystem").has(carried.ifc.predefinedType) ? en(carried.ifc.predefinedType) : $;
    const ref = g.add("IFCDISTRIBUTIONPORT", [str(guid), $, str255(name), $, str("Load point"), $, $, en("SINK"), en(PORT_DOMAIN[carried?.connector ?? ""] ?? "NOTDEFINED"), sysType]);
    counts.ports++;
    const bag = new PropertyBag();
    for (const key of [...LEGACY_QUANTITY_KEYS].sort()) {
      const v = lp.values[key];
      if (typeof v !== "number") continue;
      bag.put(homes.find([`load.${key}`]), { kind: "number", name: key, value: v, unit: QUANTITY_BINDINGS[key].unit }, "MutinyBIM_Loads");
    }
    for (const c of lp.values.custom ?? []) bag.set("MutinyBIM_Loads", { kind: "number", name: c.name, value: c.value, unit: c.unit });
    if (lp.connectionType) bag.set("MutinyBIM_Load", { kind: "text", name: "ConnectionType", value: lp.connectionType });
    if (lp.mark) bag.set("MutinyBIM_Load", { kind: "text", name: "Mark", value: lp.mark });
    if (lp.note) bag.set("MutinyBIM_Load", { kind: "text", name: "Note", value: lp.note });
    if (lp.service) bag.set("MutinyBIM_Load", { kind: "text", name: "Service", value: lp.service });
    attachSets(ref, guid, lp.id, bag);
    // Last, and nothing here can throw: a load point that fails above is in no list.
    const host = hostId ? products.get(hostId) : undefined;
    if (host && hostId) {
      const n = nests.get(hostId) ?? { host, items: [] };
      n.items.push(ref);
      nests.set(hostId, n);
    } else if (anchor.kind === "space") containIn(spaceRefs.get(anchor.id)?.levelId ?? null, anchor.id, ref);
    else if (anchor.kind === "point") containIn(storeys.has(anchor.levelId) ? anchor.levelId : null, null, ref);
    else containIn(null, null, ref);
  };
  for (const lp of elements) if (lp.kind === "load_point") guarded(lp, writeLoadPoint);
  for (const [, n] of [...nests].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    g.add("IFCRELNESTS", [str(guids.rel("IfcRelNests", [n.host.guid, "ports"])), $, $, $, n.host.ref, list(n.items)]);
  }

  // ---------------------------------------------------------------- zones
  const zoneOf = (purpose: string): IfcZoneHome => {
    const stated = opts.zonePurposeIfc?.(purpose) ?? purposeHomes.get(purpose);
    if (stated) return stated;
    const spatial = ZONE_PURPOSE_SPATIAL[purpose];
    return spatial ? { entity: "IfcSpatialZone", predefinedType: spatial } : { entity: "IfcSpatialZone", predefinedType: "USERDEFINED", objectType: rawRegistryWords(purpose) };
  };
  const referenced = new Map<string, { readonly structure: StepRef; readonly structureGuid: string; readonly items: StepRef[] }>();
  const writeZone = (z: Zone): void => {
    const guid = guids.record(z);
    const bounds = zoneBoundsOf(z);
    const home = zoneOf(z.purpose);
    const bag = new PropertyBag();
    bag.set("MutinyBIM_Zone", { kind: "text", name: "Purpose", value: z.purpose });
    const server = z.servedBy ? els[z.servedBy] : undefined;
    if (server) bag.set("MutinyBIM_Zone", { kind: "text", name: "ServedBy", value: stringField(server, "mark") ?? server.id });
    counts.zones++;
    if (bounds.kind === "spaces") {
      const ref = g.add("IFCZONE", [str(guid), $, str255(z.name), $, str255(rawRegistryWords(z.purpose)), $]);
      const members = bounds.spaceIds.map((id) => spaceRefs.get(id)?.ref).filter((r): r is StepRef => !!r);
      if (members.length > 0) g.add("IFCRELASSIGNSTOGROUP", [str(guids.rel("IfcRelAssignsToGroup", [guid])), $, $, $, list(members), $, ref]);
      attachSets(ref, guid, z.id, bag);
      return;
    }
    // A derived zone's rule states its own IFC type (a pack's rule too); others go by purpose.
    const rulePt = bounds.kind === "derived" ? derivedRules.get(bounds.rule)?.ifcPredefinedType : undefined;
    const statedPt = rulePt ?? (home.entity === "IfcSpatialZone" ? home.predefinedType : undefined);
    const pt = statedPt && predefinedTypes("IfcSpatialZone").has(statedPt) ? statedPt : "USERDEFINED";
    const objectType = pt === "USERDEFINED" ? (home.objectType ?? rawRegistryWords(z.purpose)) : null;
    let levelId: string | null = null;
    let placement: StepRef | null = null;
    let body: StepRef | null = null;
    if (bounds.kind === "outline") {
      levelId = storeys.has(bounds.levelId) ? bounds.levelId : null;
      placement = geo.placement(frameOf(bounds.levelId), geo.axis({ x: 0, y: 0, z: 0 }));
      const bottom = bounds.bottom ?? 0;
      if (bounds.top !== undefined) body = geo.prism(bounds.outline, bottom, bounds.top - bottom);
    } else if (bounds.kind === "derived") {
      const host = els[bounds.hostId];
      levelId = host ? levelOf(host) : null;
      bag.set("MutinyBIM_Zone", { kind: "text", name: "Rule", value: bounds.rule });
      bag.set("MutinyBIM_Zone", { kind: "text", name: "Host", value: host ? (stringField(host, "mark") ?? host.id) : bounds.hostId });
    } else warn(`${z.id}: zone bounds of kind "${bounds.storedKind}" are not known to this exporter; written without a shape`);
    const ref = g.add("IFCSPATIALZONE", [str(guid), $, str255(z.name), $, opt(objectType), placement ?? $, body ?? $, $, en(pt)]);
    attachSets(ref, guid, z.id, bag);
    const storey = levelId ? storeys.get(levelId) : undefined;
    const key = storey ? `storey:${levelId}` : "building";
    const r = referenced.get(key) ?? { structure: storey?.ref ?? buildingRef, structureGuid: storey?.guid ?? buildingGuid, items: [] };
    r.items.push(ref);
    referenced.set(key, r);
  };
  for (const z of elements) if (z.kind === "zone") guarded(z, writeZone);

  // ---------------------------------------------------------------- systems and circuits
  const zonesServedBy = new Map<string, string[]>();
  for (const z of elements) {
    if (z.kind !== "zone" || leftOut.has(z.id) || !z.servedBy) continue;
    const b = zoneBoundsOf(z);
    if (b.kind === "spaces") zonesServedBy.set(z.servedBy, [...(zonesServedBy.get(z.servedBy) ?? []), ...b.spaceIds]);
  }
  const writeSystem = (guid: string, name: string, row: ServiceRow | undefined, fallbackType: string, circuit: boolean): StepRef => {
    const ifc = row?.ifc;
    if (circuit || !ifc || ifc.system === "IfcDistributionSystem") {
      const entity = circuit ? "IFCDISTRIBUTIONCIRCUIT" : "IFCDISTRIBUTIONSYSTEM";
      const valid = ifc && ifc.system === "IfcDistributionSystem" && predefinedTypes("IfcDistributionSystem").has(ifc.predefinedType);
      const pt = valid ? ifc.predefinedType : "USERDEFINED";
      const objectType = pt === "USERDEFINED" ? (ifc?.objectType ?? fallbackType) : null;
      return g.add(entity, [str(guid), $, str255(name), $, opt(objectType), $, en(pt)]);
    }
    if (ifc.system === "IfcBuiltSystem") {
      const pt = predefinedTypes("IfcBuiltSystem").has(ifc.predefinedType) ? ifc.predefinedType : "USERDEFINED";
      return g.add("IFCBUILTSYSTEM", [str(guid), $, str255(name), $, opt(pt === "USERDEFINED" ? (ifc.objectType ?? fallbackType) : null), en(pt), $]);
    }
    return g.add("IFCSTRUCTURALANALYSISMODEL", [str(guid), $, str255(name), $, opt(ifc.objectType ?? null), en(/^[A-Z_0-9]+$/.test(ifc.predefinedType) ? ifc.predefinedType : "NOTDEFINED"), $, $, $, $]);
  };
  const servesSpaces = (sysRef: StepRef, sysGuid: string, spaceIds: Iterable<string>) => {
    const refs = [...new Set(spaceIds)].sort().map((id) => spaceRefs.get(id)?.ref).filter((r): r is StepRef => !!r);
    if (refs.length > 0) g.add("IFCRELSERVICESBUILDINGS", [str(guids.rel("IfcRelServicesBuildings", [sysGuid])), $, $, $, sysRef, list(refs)]);
  };
  const plannedSpaceOf = (id: string): string | null => {
    const e = els[id];
    return e?.kind === "part" && e.planned?.spaceHint ? e.planned.spaceHint : null;
  };
  // System members in one pass: runs by their system, parts by the runs they connect to.
  const runsBySystem = new Map<string, string[]>();
  const partsByRun = new Map<string, string[]>();
  for (const e of elements) {
    if ((e.kind === "run_segment" || e.kind === "run_fitting") && products.has(e.id)) push(runsBySystem, e.systemId, e.id);
    if (e.kind !== "part" || !products.has(e.id)) continue;
    // Read as stored: a part whose links can't be read has said so where its ports are written.
    const links: unknown = e.links;
    for (const l of typeof links === "object" && links !== null ? Object.values(links) : []) {
      const runId: unknown = typeof l === "object" && l !== null ? Reflect.get(l, "elementId") : null;
      if (typeof runId === "string") push(partsByRun, runId, e.id);
    }
  }
  const writeMepSystem = (sys: MepSystem): void => {
    const guid = guids.record(sys);
    const row = services.byId.get(sys.systemKind);
    if (!row) warn(`${sys.id}: system kind "${sys.systemKind}" is not in the service registry; written as a USERDEFINED distribution system`);
    const ref = writeSystem(guid, sys.name, row, rawRegistryWords(sys.systemKind), false);
    counts.systems++;
    // Which of this model's system kinds and classes it is: two kinds can share one IFC system type (a site storm
    // network and a building's storm drainage are both STORMWATER). Its own values go with it, in their homes.
    const bag = new PropertyBag();
    bag.set("MutinyBIM_System", { kind: "text", name: "Kind", value: sys.systemKind });
    if (typeof sys.classId === "string" && sys.classId !== "") bag.set("MutinyBIM_System", { kind: "text", name: "Class", value: sys.classId });
    if (sys.design?.pipe?.slopes?.length) {
      bag.set("MutinyBIM_System", { kind: "text", name: SYSTEM_SLOPE_BANDS, value: JSON.stringify(sys.design.pipe.slopes) });
    }
    attachSets(ref, guid, sys.id, bag);
    const runs = runsBySystem.get(sys.id) ?? [];
    const memberIds = new Set<string>([...runs, ...runs.flatMap((r) => partsByRun.get(r) ?? [])]);
    const members = [...memberIds].sort().map((id) => products.get(id)?.ref).filter((r): r is StepRef => !!r);
    if (members.length > 0) g.add("IFCRELASSIGNSTOGROUP", [str(guids.rel("IfcRelAssignsToGroup", [guid])), $, $, $, list(members), $, ref]);
    servesSpaces(ref, guid, [...memberIds].flatMap((id) => [...(zonesServedBy.get(id) ?? []), ...(plannedSpaceOf(id) ? [plannedSpaceOf(id) ?? ""] : [])]));
  };
  for (const sys of elements) if (sys.kind === "mep_system") guarded(sys, writeMepSystem);
  const writeCircuit = (link: ServiceLink): void => {
    const guid = guids.record(link);
    const adapter = linkAdapterId(link);
    const row = services.rows.find((r) => r.asSystem && r.adapter === adapter);
    const ref = writeSystem(guid, link.description || link.id, row, rawRegistryWords(adapter), true);
    counts.circuits++;
    const ids = [link.source.elementId, ...link.members.map((m) => m.elementId)];
    const members = [...new Set(ids)].map((id) => products.get(id)?.ref).filter((r): r is StepRef => !!r);
    if (members.length > 0) g.add("IFCRELASSIGNSTOGROUP", [str(guids.rel("IfcRelAssignsToGroup", [guid])), $, $, $, list(members), $, ref]);
    const bag = new PropertyBag();
    bag.set("MutinyBIM_Circuit", { kind: "text", name: "Role", value: link.role });
    bag.set("MutinyBIM_Circuit", { kind: "text", name: "Adapter", value: adapter });
    if (link.source.positions.length > 0) bag.set("MutinyBIM_Circuit", { kind: "text", name: "Positions", value: link.source.positions.join(",") });
    // Which member feeds the rest: the source product's GlobalId in this file, and its output. Left out when the source is not in the file.
    const source = products.get(link.source.elementId);
    if (source) {
      bag.set("MutinyBIM_Circuit", { kind: "text", name: "Source", value: source.guid });
      // The source's own name for its output (a board's bus), not an IfcDistributionPort: left out when a stored link has none.
      if (typeof link.source.port === "string" && link.source.port !== "") bag.set("MutinyBIM_Circuit", { kind: "text", name: "SourcePort", value: link.source.port });
    }
    // Which connector of each member the link serves, by the member's GlobalId: a member with several (a switchboard
    // section's three bus connectors) can't be served without it. `MemberPorts` names the connector's own
    // IfcDistributionPort in this file; `MemberConnectors` its id here, for one the file has no port for.
    const memberConnectors: Array<readonly [string, string]> = [];
    const memberPorts: Array<readonly [string, string]> = [];
    for (const m of link.members) {
      const member = products.get(m.elementId);
      if (!member || typeof m.connector !== "string" || m.connector === "") continue;
      memberConnectors.push([member.guid, m.connector]);
      const port = ports.get(`${m.elementId}|${m.connector}`);
      if (port) memberPorts.push([member.guid, port.guid]);
    }
    const byGuid = (pairs: Array<readonly [string, string]>): string => JSON.stringify(Object.fromEntries([...pairs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))));
    if (memberConnectors.length > 0) bag.set("MutinyBIM_Circuit", { kind: "text", name: "MemberConnectors", value: byGuid(memberConnectors) });
    if (memberPorts.length > 0) bag.set("MutinyBIM_Circuit", { kind: "text", name: "MemberPorts", value: byGuid(memberPorts) });
    const cls = primaryClass(registry, index, link);
    for (const field of cls && fields.getClass(cls.id) ? fields.fieldsFor(cls.id) : []) {
      if (!field.ifc || !field.read) continue;
      const value = field.read(link, { elements: els, connectorToleranceMm: model.settings.connectorToleranceMm });
      if (typeof value === "number" && Number.isFinite(value)) {
        bag.put(field.ifc, { kind: "number", name: field.label, value, unit: field.unit });
      } else if (typeof value === "boolean") {
        bag.put(field.ifc, { kind: "bool", name: field.label, value });
      } else if (typeof value === "string") {
        bag.put(field.ifc, { kind: "text", name: field.label, value });
      }
    }
    attachSets(ref, guid, link.id, bag);
    servesSpaces(ref, guid, link.members.flatMap((m) => [...(zonesServedBy.get(m.elementId) ?? []), ...(plannedSpaceOf(m.elementId) ? [plannedSpaceOf(m.elementId) ?? ""] : [])]));
  };
  for (const link of elements) if (link.kind === "service_link") guarded(link, writeCircuit);

  // ---------------------------------------------------------------- groups, containment, units, project
  for (const [name, members] of [...groupMembers].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const guid = guids.derived(`group:${name}`);
    const ref = g.add("IFCGROUP", [str(guid), $, str255(name), $, $]);
    g.add("IFCRELASSIGNSTOGROUP", [str(guids.rel("IfcRelAssignsToGroup", [guid])), $, $, $, list(members), $, ref]);
  }
  for (const [levelId, children] of [...storeyChildren].sort(([a], [b]) => ((a ?? "") < (b ?? "") ? -1 : 1))) {
    const storey = levelId ? storeys.get(levelId) : undefined;
    if (storey) aggregate(storey.ref, storey.guid, children);
    else aggregate(buildingRef, `${buildingGuid}:spaces`, children);
  }
  for (const [, c] of [...contained].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    g.add("IFCRELCONTAINEDINSPATIALSTRUCTURE", [str(guids.rel("IfcRelContainedInSpatialStructure", [c.structureGuid])), $, $, $, list(c.items), c.structure]);
  }
  for (const [, r] of [...referenced].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    g.add("IFCRELREFERENCEDINSPATIALSTRUCTURE", [str(guids.rel("IfcRelReferencedInSpatialStructure", [r.structureGuid])), $, $, $, list(r.items), r.structure]);
  }
  // A record left out took its entities with it. Nothing still in the file may point at one of them.
  if (dropped) {
    const missing = g.missingReferences();
    if (missing.length > 0) throw new Error(`IFC export left out a record that the file still points at (#${missing.slice(0, 5).join(", #")})`);
  }
  const unitAssignment = units.write(g);
  g.fill(projectHandle, "IFCPROJECT", [str(projectGuid), $, str255(projectName), opt(opts.project.description), $, opt(opts.project.number), $, list([context]), unitAssignment]);

  for (const [classId, count] of missingProxyClasses) {
    warn(`IFC export used ${PROXY} for ${count} building element${count === 1 ? "" : "s"} because class "${classId}" is unavailable. Check that the export host has the add-on or library that provides this class.`);
  }
  // Only fittings that are in the file: one whose writer failed was taken back with its covering.
  const shapeless = [...shapelessInsulation].filter((id) => guids.byRecord[id] !== undefined).length;
  const unsettledKept = keptValuesLeftOut(g);
  if (unsettledKept > 0) warn(`${unsettledKept === 1 ? "1 value" : `${unsettledKept} values`} kept from imported files left out: the file didn't say what unit ${unsettledKept === 1 ? "its number is" : "their numbers are"} in, so no measure would say ${unsettledKept === 1 ? "it" : "them"} truly. Scripts still read ${unsettledKept === 1 ? "it" : "them"} with ifc.keptSets.`);
  if (staleQuantitySets > 0) warn(`${staleQuantitySets === 1 ? "1 quantity set" : `${staleQuantitySets} quantity sets`} kept from imported files left out: the elements were edited, or had doors or windows added or taken out, since they were imported, so the file's quantities no longer describe them.`);
  for (const { id, names } of staleSizes) {
    const shown = [...new Set(names)];
    warn(`${id}: ${names.length === 1 ? "1 size" : `${names.length} sizes`} kept from its imported file left out (${shown.slice(0, 5).join(", ")}${shown.length > 5 ? ", …" : ""}): it was edited, or had doors or windows added or taken out, since it was imported, so the file's lengths, areas and volumes no longer describe it. Its other kept properties are written.`);
  }
  if (shapeless > 0) warn(`Insulation on ${shapeless} fitting${shapeless === 1 ? " is" : "s is"} in the file with its thickness and material but no shape: a shape around a fitting isn't written yet.`);
  const header = {
    description: [schema === IFC4_ARCHITECTURE_SCHEMA ? "MutinyBIM IFC4 architectural subset" : "ViewDefinition [ReferenceView]"],
    implementationLevel: "2;1",
    fileName: opts.fileName ?? `${model.modelId}.ifc`,
    timeStamp: opts.timeStamp,
    author: [opts.author ?? ""],
    organization: [opts.organization ?? ""],
    preprocessor: `MutinyBIM bim-ifc ${BIM_IFC_VERSION}`,
    originatingSystem: "MutinyBIM",
    authorization: "",
    schemas: [schema],
  };
  if (schema === IFC4_ARCHITECTURE_SCHEMA) assertIfc4ArchitectureGraph(model, g, warnings, guids.byRecord, header);
  const text = serializeStep(header, g);
  return {
    text,
    bytes: new TextEncoder().encode(text),
    report: {
      schema, counts, byEntity, skipped, warnings, globalIds: guids.byRecord,
      ...(keptSetsOutOfProfile > 0 ? { notes: [`${keptSetsOutOfProfile === 1 ? "1 set" : `${keptSetsOutOfProfile} sets`} kept from imported IFC files left out: the IFC4 architecture profile writes the model's own fields only. Export IFC4X3_ADD2 to keep them.`] } : {}),
    },
  };
}

