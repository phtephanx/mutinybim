import type { StraightSliderAttachment } from "./straight-slider";
import type { DrawingItem, SheetProps, ViewProps, ViewTemplateElement, ViewType, Viewport } from "./documents";
import { readStoredPackPins } from "./packs/pin";

/**
 * MutinyBIM domain model. All lengths are millimetres in plan coordinates
 * (x east, y north). Identity is stable and never derived from geometry.
 */
import type { ConnectorDisposition, PartTypeDefinition } from "./parts";
import type { ClearanceOverrides } from "./part-model/clearance";
import type { PartHost } from "./spatial";
import type { PortRef, RunElement } from "./routing/types";
import type { OrganizationElementRecord } from "./organization/model";
import type { SiteElement } from "./site";
import type { ServiceLink } from "./connections/types";
import type { ServiceCatalogElement } from "./catalog/types";
import type { LoadPointElement } from "./load-points/types";
import type { Question } from "./questions/types";
import type { PartMount } from "./part-mount";
import type { IntakeChoice } from "./part-model/intake-hood";
import type { MountingPlane } from "./mounting-plane";
import type { PlannedPlacement } from "./placement/types";
import type { GeometricPlacement } from "./placement/geometric";
import type { PlacementAnchor } from "./placement/anchor";
import type { DrawingUnderlay, Space, SpaceSeparator, Zone } from "./spaces/types";
import type { PackPin } from "./packs/set";
import type { GraphElement } from "./graph/types";
import type { RequirementsSourcePin } from "./graph/source";
import type { Ceiling } from "./ceilings/types";
import type { ClassificationAssignment, ConstructionStageElement } from "./qto/types";
import type { ValueBasis } from "./basis/types";
import type { ReferencePlane } from "./datums/reference-plane";

export type * from "./routing/types";

export type ElementId = string & { readonly __brand: "ElementId" };
export type ConnectionId = string & { readonly __brand: "ConnectionId" };
export type Revision = number & { readonly __brand: "Revision" };
export type ActorId = string & { readonly __brand: "ActorId" };

export const asElementId = (value: string): ElementId => value as ElementId;
export const asConnectionId = (value: string): ConnectionId => value as ConnectionId;
export const asRevision = (value: number): Revision => value as Revision;
export const asActorId = (value: string): ActorId => value as ActorId;

export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export type SystemClass = "supply" | "return" | "exhaust";

export interface RectProfile {
  readonly shape: "rect";
  readonly width: number;
  readonly height: number;
}

export interface RoundProfile {
  readonly shape: "round";
  readonly diameter: number;
}

export type Profile = RectProfile | RoundProfile;

/** Revision at which each authored field was last explicitly set. */
export type AuthoredRevisions = Readonly<Record<string, number>>;

/** The six disciplines every peer has stored since round 1 (frozen ids). */
export type KnownDiscipline = "architecture" | "structure" | "mechanical" | "plumbing" | "electrical" | "fire_protection";
/**
 * A stored discipline: the six, the four class disciplines (written when the
 * peers advertise `partition:class_disciplines`), or any id the discipline
 * registry knows (`fire_alarm`, `vt.elevators`, `firm:site_work`; written
 * when the peers advertise `disciplines:registry`). Readers keep any
 * registry-shaped id and label it from the registry (`disciplineLabel`).
 */
export type Discipline = KnownDiscipline | "civil" | "general_contracting" | "documentation" | "general" | (string & {});

/**
 * Where an element lives for area-based loading: a level, a spatial zone on
 * that level, and the discipline that owns it. Elements without one (the
 * original duct-only models) belong to DEFAULT_PARTITION.
 */
export interface Partition {
  readonly level: string;
  readonly zone: string;
  readonly discipline: Discipline;
}

/** What a connected network carries. Absent means air (the original duct models). Open: a pack's network names its own (`vt.hoistway`); readers keep it. */
export type NetworkService = "air" | "water" | "sprinkler" | "power" | (string & {});

export interface ModelElementBase {
  /** Attribution and usage notice supplied by the source of an imported element. */
  readonly sourceNotice?: string;
  readonly id: ElementId;
  readonly version: number;
  readonly authoredRev: AuthoredRevisions;
  readonly partition?: Partition;
  /** Group it belongs to (organization/model.ts). Absent: General. */
  readonly groupId?: string;
  /** Phase it is created in. Absent: New construction. */
  readonly phaseCreated?: string;
  /** Phase it is demolished in. Absent: not demolished. */
  readonly phaseDemolished?: string;
}

/** The fields every connected-network record keeps (an add-on's typed kinds extend it). */
export interface ElementBase extends ModelElementBase {
  readonly systemClass: SystemClass;
  readonly service?: NetworkService;
  /**
   * Values the add-on that owns the kind keeps, by parameter key
   * (`ELEMENT_KIND_POINT`, `kinds/`). Records written before contract 1.7.0
   * keep them in flat fields their add-on names instead; read either through
   * `kindValue`. Written only to peers advertising `kinds:addon_owned`.
   */
  readonly values?: Readonly<Record<string, ParamValue>>;
  /** Record schema version (`schema-version/`). Absent: 1. */
  readonly schemaVersion?: number;
}

/**
 * Kinds an add-on gives a TypeScript shape to, for code that narrows on them
 * by `kind`. Empty here; an add-on fills it by declaration merging:
 * `declare module "@permitzip/bim-kernel/types" { interface AddOnElementTypes { "<kind>": <Its interface> } }`.
 * Their stored shape, connector ends, placement and everything else they are
 * stay their add-on's kind rows (`ELEMENT_KIND_POINT`).
 */
export interface AddOnElementTypes {}

/** Any record of a kind an add-on in this build types (`AddOnElementTypes`); none in a bare kernel build. */
export type AddOnElement = AddOnElementTypes[keyof AddOnElementTypes];

/** Lock states commands know how to explain. Readers keep any other string a newer peer wrote. */
export const KNOWN_LOCK_STATES = ["existing", "issued"] as const;
export type KnownLockState = (typeof KNOWN_LOCK_STATES)[number];

/** A per-element lock (KERNEL-FOUNDATION §3.9): commands refuse to change the element, with `reason` in the refusal. */
export interface LockState {
  readonly state: KnownLockState | (string & {});
  /** Why, in the words of whoever locked it ("Surveyed as built, Oct 2026"). */
  readonly reason: string;
  /** Who locked it (the actor id). */
  readonly by?: string;
  /** When, ISO 8601. */
  readonly at?: string;
}

/** What a layer does in its assembly. Open: a pack adds its own (`fp.rated_board`). */
export const KNOWN_MATERIAL_LAYER_FUNCTIONS = ["structure", "substrate", "insulation", "membrane", "air_gap", "finish", "air_barrier", "vapor_retarder"] as const;
export type MaterialLayerFunction = (typeof KNOWN_MATERIAL_LAYER_FUNCTIONS)[number] | (string & {});

const NAMESPACED_LAYER_FUNCTION = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

/** Whether a layer may name `f`: one of the kernel's words, or an add-on's `<pack>.<word>`. Every writer (project sets, add-on rows) checks this one rule. */
export function isMaterialLayerFunction(f: string): boolean {
  return (KNOWN_MATERIAL_LAYER_FUNCTIONS as readonly string[]).includes(f) || NAMESPACED_LAYER_FUNCTION.test(f);
}

export interface MaterialLayer {
  readonly materialId: string;
  readonly thicknessMm: number;
  readonly function?: MaterialLayerFunction;
}

/** A wall, slab or roof build-up, exterior (or top) first. Referenced by id from a type's or an element's `values` (`elements/material-layers.ts`). */
export interface MaterialLayerSet {
  readonly id: string;
  /** Optional human-readable assembly name shown in pickers and schedules. */
  readonly name?: string;
  readonly layers: readonly MaterialLayer[];
}

/**
 * The part of `ElementCore` every classified record can carry: zones,
 * spaces, systems, run segments and parts as well as the building kinds.
 * Parts keep their own `values` (their type's instance parameters), so for
 * them only `classId` and `provenance` apply. Written only to peers
 * advertising `elements:core`.
 */
/** Where a copy came from: the linked model (stable across its versions), the element's IFC GlobalId, the version copied and a fingerprint of the source's shape then. */
export interface LinkedCopyStamp {
  readonly linkId: string;
  readonly globalId: string;
  readonly version: string;
  readonly fingerprint: string;
}

/** Source identity shared by imported records in every discipline. */
export interface ImportProvenance {
  readonly ifcGlobalId?: string;
  /** Stable linked model id, even if the host omits the version history. */
  readonly ifcReferenceId?: string;
  /** Source parts folded into this one record by the import rule. Older imports only identify the whole. */
  readonly ifcPartGlobalIds?: readonly string[];
  readonly source?: string;
  /**
   * Every property set and quantity set the file gave the object, its type's first, kept as the file has them when
   * it converted to a native element (`import/kept-sets.ts`). A set several elements of the import carry alike is
   * stored once, on an `ifc_set` record, and stands here as `{ shared: <its id> }`. Read through `keptSetsOf`. Fields
   * the model maps are read from these too, but an edit changes the field, not this copy.
   */
  readonly ifcSets?: readonly IfcKeptSetEntry[];
  /**
   * A fingerprint of the element as it landed, taken without its provenance. The kept quantity sets describe that
   * shape: once the element no longer matches it, they are no longer written to IFC (`keptSetsCurrent`).
   */
  readonly ifcSetsOf?: string;
}

/** A text, number or truth value as a file gives it in a property. */
export type IfcKeptScalar = string | number | boolean;

/**
 * How a number is measured, as the file says. `measure`: the IFC measure type it is written as (`IFCLENGTHMEASURE`,
 * `IFCLABEL`). `unit`: the bim-units code its number is in, when the file settles one; a number whose measure has a
 * unit the file doesn't settle keeps the file's number and no `unit`.
 */
export interface IfcKeptMeasure {
  readonly measure?: string;
  readonly unit?: string;
}

/** What one property or quantity holds, kept as the file writes it: one value, a list, a range, a choice, a table or a group of properties. */
export type IfcKeptValue =
  | (IfcKeptMeasure & { readonly kind: "single"; readonly value: IfcKeptScalar | null })
  | (IfcKeptMeasure & { readonly kind: "list"; readonly values: readonly IfcKeptScalar[] })
  | (IfcKeptMeasure & { readonly kind: "bounded"; readonly lower?: IfcKeptScalar; readonly upper?: IfcKeptScalar; readonly setPoint?: IfcKeptScalar })
  | (IfcKeptMeasure & {
      readonly kind: "enumerated";
      readonly values: readonly IfcKeptScalar[];
      /** The enumeration the values are chosen from, when the file names one. */
      readonly enumeration?: { readonly name: string; readonly choices: readonly IfcKeptScalar[] };
    })
  | {
      readonly kind: "table";
      readonly defining: readonly IfcKeptScalar[];
      readonly defined: readonly IfcKeptScalar[];
      readonly definingMeasure?: IfcKeptMeasure;
      readonly definedMeasure?: IfcKeptMeasure;
      readonly expression?: string;
      /** IFC4's `CurveInterpolation` (`LINEAR`, `LOG_LINEAR`, …). */
      readonly interpolation?: string;
    }
  | { readonly kind: "complex"; readonly usage?: string; readonly properties: readonly IfcKeptProperty[] }
  | {
      readonly kind: "quantity";
      /** The quantity's kind: `length`, `area`, `volume`, `weight`, `time`, `count` or `number` (IFC4.3's IfcQuantityNumber). */
      readonly quantity: IfcKeptQuantityKind;
      readonly value: number;
      readonly unit?: string;
      readonly formula?: string;
    };

export type IfcKeptQuantityKind = "length" | "area" | "volume" | "weight" | "time" | "count" | "number";

export interface IfcKeptProperty {
  readonly name: string;
  readonly description?: string;
  readonly value: IfcKeptValue;
}

/** A property set (`properties`) or quantity set (`quantities`) as the file gives it. */
/** What a kept-set list holds where a set shared by several imported elements stands: its `ifc_set` record's id. */
export interface IfcKeptSetRef {
  readonly shared: string;
}

/** A kept set, or a reference to a shared one, as an element's `provenance.ifcSets` stores it. */
export type IfcKeptSetEntry = IfcKeptSet | IfcKeptSetRef;

export interface IfcKeptSet {
  readonly name: string;
  readonly kind: "properties" | "quantities";
  readonly description?: string;
  readonly properties: readonly IfcKeptProperty[];
}

export interface ClassifiedCore {
  /** The class it is (`arch.wall`, a pack's `zz.partition`). Absent: recognised from its kind and fields. An explicit class wins over recognition. */
  readonly classId?: string;
  readonly provenance?: ImportProvenance & {
    readonly basis?: ValueBasis;
    /** Copied from a linked model's element and kept in step with it (`reference-geometry/linked-copies.ts`). */
    readonly linkedCopy?: LinkedCopyStamp;
  };
  /** How far along each value is, by parameter key (`basis/`, D4). Absent: "not recorded". */
  readonly valueBasis?: Readonly<Record<string, ValueBasis>>;
}

/** `ClassifiedCore` with instance values by parameter key (zones, spaces, systems, run segments). */
export interface ValuedCore extends ClassifiedCore {
  readonly values?: Readonly<Record<string, ParamValue>>;
}

/**
 * What every typed element can carry (KERNEL-FOUNDATION §3.1), all optional
 * so every stored record reads as it did. The kind's own flat fields (a
 * wall's `start` / `end`, a slab's `outline`) stay authoritative for older
 * readers; commands that set `placement` mirror it into them. Written only to
 * peers advertising `elements:core` (`elements/feature.ts`).
 */
export interface ElementCore extends ClassifiedCore {
  /** A type element it takes type values from (a section, a wall type, an inlet structure). */
  readonly typeId?: ElementId;
  /** Instance values by parameter key. */
  readonly values?: Readonly<Record<string, ParamValue>>;
  /** Where it sits beyond the flat fields: justification, a path with stations, an area with holes. */
  readonly placement?: GeometricPlacement;
  readonly locked?: LockState;
  /**
   * `recognised`: `classId` was filled by the upgrade on edit from recognition,
   * so it follows the fields recognition reads (a door turned into a window);
   * absent with a `classId`: set explicitly, never changed by recognition.
   */
  readonly classSource?: "recognised";
  /** Record schema version (`schema-version/`). Absent: 1. */
  readonly schemaVersion?: number;
  /** Codes from registered classification systems (cost codes first); an instance's code for a system wins over its type's. Written only to peers advertising `qto:classification`. */
  readonly classification?: readonly ClassificationAssignment[];
  /** The construction stage it is built in (`construction_stage` record id). Written only to peers advertising `construction:stages`. */
  readonly constructionStageId?: string;
}

/**
 * The longest mark (an opening's, a part's, a load point's) the model keeps: IFC's
 * `Tag` is an IfcIdentifier of up to 255 characters, so a mark round-trips whole.
 * Every writer, import and intake path checks this one limit. It was 40 before; a
 * model saved then is still valid (a longer limit accepts every older mark).
 */
export const MARK_MAX_LENGTH = 255;

export const KNOWN_OPENING_TYPES = ["door", "window"] as const;
export type OpeningType = (typeof KNOWN_OPENING_TYPES)[number] | (string & {});

export const KNOWN_COMPONENT_CATEGORIES = ["furniture", "casework", "ceiling", "floor_finish", "curtain_panel", "mullion", "footing"] as const;
export type ComponentCategory = (typeof KNOWN_COMPONENT_CATEGORIES)[number] | (string & {});

export const KNOWN_COLUMN_MATERIALS = ["concrete", "steel"] as const;
export type ColumnMaterial = (typeof KNOWN_COLUMN_MATERIALS)[number] | (string & {});

/** The other wall and the part that one end of this wall is intended to meet in plan. */
export interface WallEndAttachment {
  readonly wallId: ElementId;
  readonly part: "start" | "end" | "face" | (string & {});
}

export interface Wall extends ModelElementBase, ElementCore {
  readonly kind: "wall";
  /** Authored. */
  readonly start: Vec2;
  /** Authored. */
  readonly end: Vec2;
  readonly thickness: number;
  readonly height: number;
  readonly wallType: string;
  /** Opt-in, one-sided intent. The current join is derived independently from geometry. */
  readonly endAttachments?: Readonly<Partial<Record<"start" | "end", WallEndAttachment>>>;
  /**
   * Non-level wall base/top along its length, in mm above its level at stations
   * from its start: either derived from a non-level top/base surface binding (a
   * sloped roof over it, two slabs of different depth) or preserved from an
   * imported sloped, stepped, or gable wall body. Absent: flat. `height` is
   * then the tallest stretch. Editing placement/height on an unbound wall
   * without a surface binding flattens `bodyProfile` back to `height`.
   */
  readonly bodyProfile?: readonly WallBodyPoint[];
}

/** One station of a wall's body profile, mm: distance from its start, its base and top above its level. */
export interface WallBodyPoint {
  readonly atMm: number;
  readonly baseMm: number;
  readonly topMm: number;
}

export interface Slab extends ModelElementBase, ElementCore {
  readonly kind: "slab";
  readonly outline: readonly Vec2[];
  readonly thickness: number;
  /**
   * Turned-down or thickened edges: concrete hanging below the slab's underside
   * along its edges (`placement/slab-edge-thickening.ts`). Absent: none, and
   * the slab is exactly its outline and `thickness`. `thickness` stays the
   * slab's own; an edge thickening never changes what a reader takes from it.
   */
  readonly edgeThickenings?: readonly SlabEdgeThickening[];
}

/** A slab edge's cross-section: a plain rectangle, or narrower at the bottom than at the slab's underside. */
export type SlabEdgeThickeningProfile = "rectangular" | "tapered";

/**
 * Which stretch of a slab's outline a thickening follows. The slab's outline has
 * no vertex ids, so the reference is the stretch's two end points as drawn
 * (walking the outline counter-clockwise, `from` to `to`), with the edge's place in
 * the outline as a fallback for a drag or move of the whole outline. Edits made
 * through `set_element_placement` refresh it; see `readSlabEdgeThickenings`.
 */
export interface SlabEdgeRun {
  readonly from: Vec2;
  readonly to: Vec2;
  /** Index of the first edge of the run in the counter-clockwise outline (edge i runs from vertex i to i + 1). */
  readonly ordinal: number;
  /** Edges in the run, at least 1 and fewer than the outline's. */
  readonly edgeCount: number;
  /** Vertices of the outline when the run was bound. */
  readonly vertexCount: number;
}

/**
 * One turned-down or thickened edge: a band `widthMm` wide inside the slab's
 * edge along `run`, hanging `depthMm` below the slab's underside, its outer face
 * flush with the slab's edge. A `tapered` one narrows to `bottomWidthMm` at its bottom.
 */
export interface SlabEdgeThickening {
  /** Unique within the slab; the command names it. */
  readonly id: string;
  readonly run: SlabEdgeRun;
  readonly widthMm: number;
  readonly depthMm: number;
  readonly profile: SlabEdgeThickeningProfile;
  /** Tapered only: the width at the bottom, over 0 and under `widthMm`. */
  readonly bottomWidthMm?: number;
}

/** A door or window hosted in a wall, placed by distance along the wall from its start. */
export interface Opening extends ModelElementBase, ElementCore {
  readonly kind: "opening";
  /** Writers send a known type; a newer peer's (`louver`, `skylight`) is kept. */
  readonly openingType: OpeningType;
  readonly mark: string;
  readonly hostId: ElementId;
  /** Authored: centre distance from the host wall's start. */
  readonly offset: number;
  readonly width: number;
  readonly height: number;
  /** Derived: world position of the fill centre, or the cut centre when unfilled. */
  readonly position: Vec2;
}

export interface Room extends ModelElementBase, ElementCore {
  readonly kind: "room";
  readonly number: string;
  readonly name: string;
  readonly outline: readonly Vec2[];
  readonly areaSqM: number;
  /**
   * Floor to ceiling, mm, as the room's body was drawn (an imported space's extrusion depth). Absent: not stated; an
   * IFC export then sweeps the room to the next storey, or a display height it names. Its floor is the area
   * placement's `offsetMm` above its level (absent: on the level). See `roomBody`.
   */
  readonly heightMm?: number;
}

export interface GridLine extends ModelElementBase, ElementCore {
  readonly kind: "grid";
  readonly label: string;
  readonly start: Vec2;
  readonly end: Vec2;
}

/**
 * A corner of a beam's or column's own cross-section outline, mm (`elements/member-section.ts`):
 * a beam's across its line (x to its left, y up from its top), a column's in plan around its point.
 */
export interface SectionPoint {
  readonly x: number;
  readonly y: number;
}

export interface Column extends ModelElementBase, ElementCore {
  readonly kind: "column";
  /** Writers send a known material; a newer peer's (`timber`, `masonry`) is kept. */
  readonly material: ColumnMaterial;
  readonly position: Vec2;
  readonly size: Vec2;
  /** Unconnected or level-tied height, mm. Absent on older records (falls back to storey height). */
  readonly height?: number;
  /**
   * Its own plan section, one closed outer ring (an imported I or H), in its turned axes around
   * `position`. `size` stays its outer box, which is what a reader that can't use an outline draws. Counts only
   * while `size` matches its box (`memberSectionOutline`). Absent: a rectangle of `size`.
   */
  readonly sectionOutline?: readonly SectionPoint[];
  /** A void inside the outline: one closed ring, in the same frame. Its interior contributes no material. */
  readonly sectionHole?: readonly SectionPoint[];
}

/** Default cross-section width for a plain rectangular beam when neither the beam nor its type specifies one, mm. */
export const DEFAULT_BEAM_WIDTH_MM = 200;
/** Default cross-section depth for a plain rectangular beam when neither the beam nor its type specifies one, mm. */
export const DEFAULT_BEAM_DEPTH_MM = 400;

export interface Beam extends ModelElementBase, ElementCore {
  readonly kind: "beam";
  readonly sectionName: string;
  readonly start: Vec2;
  readonly end: Vec2;
  /** Rectangular cross-section width across the beam's line, mm. Absent on older records (falls back to type size or 200 mm). */
  readonly widthMm?: number;
  /** Cross-section depth, mm. Absent on older records (falls back to type size or 400 mm). */
  readonly depthMm?: number;
  /**
   * Its own cross-section, one closed outer ring (an imported I, L or angle), across its line, y up. The
   * outline's top is placed at the beam's line, whatever height it was drawn at (`beamSectionFromTop`). `widthMm` / `depthMm` stay its outer box, which is what a reader that can't use an outline draws.
   * Counts only while they match its box (`memberSectionOutline`). Absent: a rectangle of `widthMm` × `depthMm`.
   */
  readonly sectionOutline?: readonly SectionPoint[];
  /** A void inside the outline: one closed ring, in the same frame. Its interior contributes no material. */
  readonly sectionHole?: readonly SectionPoint[];
}

/** One level's piece of a vertical riser. All pieces sharing `riserId` are one riser through the building. */
export interface RiserSegment extends ModelElementBase {
  readonly kind: "riser_segment";
  readonly riserId: string;
  readonly service: NetworkService;
  readonly position: Vec2;
  /** Authored. */
  readonly profile: Profile;
}

export interface ViewElement extends ModelElementBase {
  readonly kind: "view";
  readonly name: string;
  readonly viewType: ViewType;
  readonly cropMin: Vec2;
  readonly cropMax: Vec2;
  readonly props?: ViewProps;
  /** Removed (kept so undo can bring it back). */
  readonly deleted?: boolean;
}

export interface Sheet extends ModelElementBase {
  readonly kind: "sheet";
  readonly number: string;
  readonly title: string;
  readonly viewIds: readonly ElementId[];
  readonly props?: SheetProps;
  readonly deleted?: boolean;
}

/** An annotation that follows its target: position = target anchor + offset. */
export interface Tag extends ModelElementBase {
  readonly kind: "tag";
  readonly targetId: ElementId;
  /** Authored. */
  readonly offset: Vec2;
  /** Authored. */
  readonly text: string;
  /** Derived. */
  readonly position: Vec2;
}

/** A dimension between two elements' anchors; the measured value always recomputes. */
export interface Dimension extends ModelElementBase {
  readonly kind: "dimension";
  readonly aId: ElementId;
  readonly bId: ElementId;
  readonly offset: number;
  /** Derived. */
  readonly valueMm: number;
}

/** A placed family instance with no connectors: furniture, casework, ceilings, finishes, curtain wall, footings. */
export interface Component extends ModelElementBase, ElementCore {
  readonly kind: "component";
  /** Writers send a known category; a newer peer's (`paving`, `curb`) is kept. */
  readonly category: ComponentCategory;
  readonly typeName: string;
  readonly position: Vec2;
  readonly size: Vec2;
  readonly rotationDeg: number;
  /**
   * Furniture and casework: its height, mm, from its base (its point placement's offset above its level).
   * Absent: drawn at its category's height from the floor, as before (`elements/component-box.ts`).
   */
  readonly height?: number;
  /**
   * Placement: what its plan position follows (a column, a grid intersection, a grid line), plus an eccentric
   * offset. Absent: placed by hand, as before. Written by `set_element_anchor`; resolved inside every edit
   * (`placement/anchor-follow.ts`). Not a statement about what it supports or carries.
   */
  readonly anchor?: PlacementAnchor;
  /**
   * What it is built to carry: element ids (any class, imported ones included), geometry and bookkeeping only.
   * Moves nothing and derives no load. Written by `set_element_supports`. Absent: none stated.
   */
  readonly supports?: readonly ElementId[];
}

/**
 * A storey: the datum parts are hosted to. Placed parts store their level id
 * and an offset above it, so moving a level's elevation moves its parts.
 */
export interface Level extends ModelElementBase {
  readonly kind: "level";
  readonly name: string;
  /** Floor elevation above project zero. */
  readonly elevationMm: number;
  /** True for an occupied floor story, false for a ceiling/soffit/roof/parapet reference datum. When absent, inferred from the level name. */
  readonly buildingStory?: boolean;
  /** The linked model storey it was made from or matched to; a re-sync updates the level from it. Absent: drawn by a person. */
  readonly source?: LevelSource;
  /** Per linked model (its link id), the storey a person said this level is, when the names and heights don't settle it (`set_level_linked_storey`). */
  readonly linkedStoreys?: Readonly<Record<string, string>>;
  /** Made by `ensure_starter_level` for an empty model and not yet renamed, moved or tied to a linked model. */
  readonly starter?: true;
}

export interface LevelSource {
  /** The linked model (reference id). */
  readonly referenceId: string;
  /** The storey's IFC GlobalId. */
  readonly storeyId: string;
  /** The storey's name when last synced. A level still called that is renamed when the architect renames the storey; one a person named keeps its name. */
  readonly storeyName: string;
}

/**
 * One family type pinned inside the model (see parts.ts for the shape of the
 * definition). Issue captures the model, so it captures every type it uses.
 */
export interface PartTypeElement extends ModelElementBase {
  readonly kind: "part_type";
  readonly definition: PartTypeDefinition;
}

/**
 * A shared type for building and structure elements (a W12x26 section, a
 * 2x6 exterior wall type, a 450 mm footing): a class, a name and type values.
 * Walls, beams, columns, slabs and the rest reference it through
 * `ElementCore.typeId`; an instance's own value wins over the type's
 * (`elements/types.ts` `elementTypeValue`). Parts keep `part_type`, which
 * carries geometry and connectors. Written only to peers advertising
 * `elements:types`.
 */
/** Drawn dimensions carried by an element type, mm (applied when creating or retyping an element). */
export interface ElementTypeSize {
  readonly thicknessMm?: number;
  readonly widthMm?: number;
  readonly heightMm?: number;
  readonly depthMm?: number;
}

export interface ElementTypeElement extends ModelElementBase, ValuedCore {
  readonly kind: "element_type";
  /** Codes from registered classification systems, inherited by its instances (`qto:classification`). */
  readonly classification?: readonly ClassificationAssignment[];
  readonly name: string;
  /** Element kinds it may type (`["beam"]`). Absent: any building or structure kind. */
  readonly forKinds?: readonly string[];
  /** Drawn dimensions for elements of this type, mm (`create_element` and `set_element_type`). */
  readonly size?: ElementTypeSize;
}

/** A placed instance of a part type, hosted to a level. */
export interface PartInstance extends ModelElementBase, ClassifiedCore {
  readonly kind: "part";
  /** Optional child-owned named slider relation, separate from its actual parked geometry. */
  readonly straightSlider?: StraightSliderAttachment;
  readonly typeId: ElementId;
  readonly levelId: ElementId;
  /** Insertion point in plan. Authored. */
  readonly position: Vec2;
  /** Insertion point height above the level. Authored. */
  readonly offsetMm: number;
  /** Rotation about the vertical axis, degrees counter-clockwise from east. Authored. */
  readonly rotationDeg: number;
  readonly mark: string;
  /** Instance parameter values, validated against the type's instance schema. */
  readonly values: Readonly<Record<string, ParamValue>>;
  /** Runs connected to this part, by connector id. The run holds the link back. */
  readonly links?: Readonly<Record<string, PortRef>>;
  /** Served-from links serving this part, by connector id (connections/). The link holds the link back. */
  readonly served?: Readonly<Record<string, ElementId>>;
  /** Served-from links this part is the source of, in the order they were made. */
  readonly feeds?: readonly ElementId[];
  /** One straight run this hardware bears against. A contact declaration, never a network port or motion constraint. */
  readonly supportedRunId?: ElementId;
  /** The slab or roof it stands on (spatial.ts). Authored. */
  readonly host?: PartHost;
  /** Curb or rail height between its host and its base, mm. Authored. */
  readonly curbMm?: number;
  /** This part's changes to its type's clearance zones, by zone id (part-model/clearance.ts). Authored. */
  readonly clearances?: ClearanceOverrides;
  /** Authored: which of its type's named positions it is in (open, closed…; part-model/clearance.ts). Absent: the type's first. */
  readonly positionId?: string;
  /** Authored: turned over or on its side relative to how the type is drawn (part-mount.ts). Absent: as drawn. */
  readonly mount?: PartMount;
  /** Authored: hood, louver or screen per duct opening, over the type's (part-model/intake-hood.ts). */
  readonly intakes?: Readonly<Record<string, IntakeChoice>>;
  /** Authored: connectors intentionally left unconnected, by connector id. */
  readonly connectorDispositions?: Readonly<Record<string, ConnectorDisposition>>;
  /** Authored: the mounting plane it was placed on; changing the plane's height moves it (mounting-plane.ts). */
  readonly planeId?: ElementId;
  /**
   * Authored: not placed yet (placement/types.ts). While set, levelId,
   * position, offsetMm and rotationDeg are placeholders; read placement only
   * through `placementOf` / `isPlaced`.
   */
  readonly planned?: PlannedPlacement;
}

export type ParamValue = number | string | boolean;

export type BuildingElement = Wall | Slab | Opening | Room | GridLine | Column | Beam | RiserSegment | Component | Ceiling;
export type DocumentElement = ViewElement | ViewTemplateElement | Sheet | Tag | Dimension | Viewport | DrawingItem;
export type PartElement = Level | PartTypeElement | PartInstance | MountingPlane | ElementTypeElement;

/** A group, phase, phase filter or the active-group/phase settings (organization/model.ts). */
export type OrganizationElement = OrganizationElementRecord;

/** The engineers' spaces, zones and the PDF / CAD pages they trace over (spaces/types.ts). */
export type SpatialDesignElement = Space | Zone | DrawingUnderlay | SpaceSeparator;

export type BimElement = AddOnElement | BuildingElement | DocumentElement | PartElement | RunElement | OrganizationElement | SiteElement | ServiceLink | ServiceCatalogElement | LoadPointElement | SpatialDesignElement | Question | GraphElement | ConstructionStageElement | ReferencePlane;
export type ElementKind = BimElement["kind"];

/** The connector end names stored models have used since round 1. */
export type KnownConnectorEnd = "start" | "end" | "in" | "out" | "host" | "branch";
/**
 * A named connector end. Which ends a kind has, which lead downstream and
 * where each sits are its kind row's (`ELEMENT_KIND_POINT` `connectorEnds`);
 * an add-on's kind names its own ends. Open: readers keep any name.
 */
export type ConnectorEnd = KnownConnectorEnd | (string & {});

/**
 * A stored record of a kind this build's union doesn't name (an add-on's
 * kind, a non-drawn record, a kind a newer peer wrote). Readers keep it as
 * stored and reach its fields by name; its kind row, when one is in force,
 * says what it is.
 */
export interface UnknownRecord extends ModelElementBase {
  readonly kind: string;
  readonly [field: string]: unknown;
}

export interface ConnectorRef {
  readonly elementId: ElementId;
  readonly end: ConnectorEnd;
}

export interface Connection {
  readonly id: ConnectionId;
  readonly a: ConnectorRef;
  readonly b: ConnectorRef;
}

export interface ModelState {
  readonly modelId: string;
  readonly revision: Revision;
  readonly elements: Readonly<Record<string, BimElement>>;
  readonly connections: readonly Connection[];
  readonly settings: ModelSettings;
}

export interface ModelSettings {
  /** Minimum straight length of any duct segment. */
  readonly minStraightMm: number;
  /** Clearance from a host end to a tap centreline. */
  readonly tapEndClearanceMm: number;
  /** Minimum centre-to-centre spacing of taps on one host. */
  readonly minTapSpacingMm: number;
  /** Connector coincidence tolerance. */
  readonly connectorToleranceMm: number;
  /**
   * Add-on packs this model uses, beyond the built-in ones (`packs/set.ts`).
   * Written only to peers advertising `PACKS_PINS_FEATURE`; readers keep pins
   * for packs this release lacks and the host reports them as missing.
   */
  readonly packs?: readonly PackPin[];
  /**
   * Which requirements sources govern each discipline, highest first
   * (`graph/source.ts`, contract 1.4.0). Readers keep pins for sources this
   * host lacks; absent: bound host snapshots, then add-on sources, then the
   * model's own local rules.
   */
  readonly requirementsSources?: readonly RequirementsSourcePin[];
  /**
   * When true, editing an element or system governed by an active un-superseded
   * determination is refused unless the same command/batch supersedes it or
   * passes explicit `overrideDeterminationIds`. Default false.
   */
  readonly strictProvenance?: boolean;
  /**
   * The units the model's sentences (refusals, problems) print lengths in:
   * feet and inches to 1/16" or whole millimetres (`display-units.ts`).
   * Absent: feet and inches. Values stay in mm either way.
   */
  readonly unitSystem?: "imperial" | "metric";
  /**
   * Whether an agent's script results on this model's branches wait for a
   * person's approval at each step (`branchApprovalsOf`). Read from Main
   * only, set on Main by a model manager (its owner) with
   * `set_branch_approvals`; Main itself always asks. Absent: "each_step".
   */
  readonly branchApprovals?: BranchApprovals;
}

/**
 * The branch approval rule (#1402): "none" lets an agent's ordinary model
 * edits on a verified development branch land without a per-step approval, for anyone who may edit
 * that branch; "each_step" asks a person for every result, as on Main.
 * Sign-offs and locks, writes outside the model, file exports, proposing a
 * merge to Main and closing a branch always ask.
 */
export type BranchApprovals = "each_step" | "none";

/** Existing and new models require approval until the owner opts in on Main. */
export const DEFAULT_BRANCH_APPROVALS: BranchApprovals = "each_step";

/** The branch approval rule in force on a model, read from its Main settings. */
export function branchApprovalsOf(settings: Pick<ModelSettings, "branchApprovals"> | undefined): BranchApprovals {
  return settings?.branchApprovals ?? DEFAULT_BRANCH_APPROVALS;
}

export const DEFAULT_PARTITION: Partition = { level: "L1", zone: "Z1", discipline: "mechanical" };

export const DEFAULT_SETTINGS: ModelSettings = {
  minStraightMm: 150,
  tapEndClearanceMm: 300,
  minTapSpacingMm: 600,
  connectorToleranceMm: 0.5,
};

const SETTING_KEYS = ["minStraightMm", "tapEndClearanceMm", "minTapSpacingMm", "connectorToleranceMm"] as const;

/**
 * Model settings as stored or sent. Models first opened before Oct 22 2026
 * hold them JSON-encoded a second time (a string); every comparison against
 * an undefined tolerance then fails, and each drag refused as "pulled back
 * past the elbow". Throws when the value isn't settings at all.
 */
export function readModelSettings(raw: unknown): ModelSettings {
  let value: unknown = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch (err) {
      throw new Error(`Model settings are not readable JSON: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (typeof value !== "object" || value === null) throw new Error(`Model settings must be an object, got ${value === null ? "null" : typeof value}`);
  const out: Record<(typeof SETTING_KEYS)[number], number> = { ...DEFAULT_SETTINGS };
  for (const key of SETTING_KEYS) {
    const v: unknown = (value as Record<string, unknown>)[key];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new Error(`Model setting ${key} must be a number of mm, got ${JSON.stringify(v)}`);
    out[key] = v;
  }
  const packs = readPackPins((value as Record<string, unknown>).packs);
  const requirementsSources = readRequirementsSourcePins((value as Record<string, unknown>).requirementsSources);
  const rawStrictProvenance = (value as Record<string, unknown>).strictProvenance;
  const strictProvenance = typeof rawStrictProvenance === "boolean" ? rawStrictProvenance : undefined;
  const rawUnitSystem = (value as Record<string, unknown>).unitSystem;
  const unitSystem = rawUnitSystem === "imperial" || rawUnitSystem === "metric" ? rawUnitSystem : undefined;
  const rawBranchApprovals = (value as Record<string, unknown>).branchApprovals;
  const branchApprovals = rawBranchApprovals === "each_step" || rawBranchApprovals === "none" ? rawBranchApprovals : undefined;
  return {
    ...out,
    ...(packs ? { packs } : {}),
    ...(requirementsSources ? { requirementsSources } : {}),
    ...(strictProvenance !== undefined ? { strictProvenance } : {}),
    ...(unitSystem !== undefined ? { unitSystem } : {}),
    ...(branchApprovals !== undefined ? { branchApprovals } : {}),
  };
}

/** Stored requirements-source pins, kept for sources this host lacks; a malformed list is reported and dropped, never half-read. */
function readRequirementsSourcePins(raw: unknown): readonly RequirementsSourcePin[] | undefined {
  if (raw === undefined) return undefined;
  const valid = Array.isArray(raw) && raw.every((p: unknown) => typeof p === "object" && p !== null && typeof (p as { discipline?: unknown }).discipline === "string" && Array.isArray((p as { sources?: unknown }).sources) && ((p as { sources: unknown[] }).sources).every((s) => typeof s === "string"));
  if (!valid) {
    console.error("[bim-kernel] model settings `requirementsSources` is not a list of { discipline, sources }; ignoring it", { requirementsSources: raw });
    return undefined;
  }
  return (raw as readonly { discipline: string; sources: readonly string[] }[]).map((p) => ({ discipline: p.discipline, sources: [...p.sources] }));
}

/** Stored pack pins, kept for packs this release lacks, with their digest and trust tier (round 11 A11); one unreadable pin is reported and left out. */
function readPackPins(raw: unknown): readonly PackPin[] | undefined {
  return readStoredPackPins(raw);
}
