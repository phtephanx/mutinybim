import type { Measure, Quantity, UnitFor } from "@permitzip/bim-units";
import type { BimElement, ElementId, IfcKeptSet, ParamValue, RunSize, Vec2 } from "../types";
import type { PartExportClass } from "../parts";
import type { LateralJustification, VerticalJustification } from "../placement/geometric";
import type { PipeDesign } from "../routing/pipe/design";
import type { ImportMaterial } from "./material-look";

/**
 * A linked model's products as the importer reads them, before anything
 * decides what they become (round 9 I9). Neutral: an IFC reader fills it
 * (`@permitzip/bim-ifc`), and so could any other open format. Lengths are
 * millimetres in the host model's plan frame (x east, y north, z up), the
 * linked model's placement already applied.
 */
export interface ImportPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** A plane profile pushed along a vector: the one solid the importer reads exactly. */
export interface ImportExtrusion {
  /** The profile's outline in world space, in order (a circle is sampled; `radius` says it was one). */
  readonly base: readonly ImportPoint[];
  /** Where the profile moves to: `base[i] + along` is the far face. */
  readonly along: ImportPoint;
  /** Set when the profile is a circle: its centre and radius. */
  readonly circle?: { readonly centre: ImportPoint; readonly radius: number };
  /**
   * A beam's or column's: the world point its solid is placed at, the origin of the profile's plane. Its section is
   * drawn around it, maybe off-centre, so it is the member's line (a beam's) or point (a column's) in the file.
   */
  readonly origin?: ImportPoint;
  /** Set when the profile is a rectangle: its two side lengths (first along the profile's own x). */
  readonly rectangle?: { readonly x: number; readonly y: number };
  /** Both boundaries of this swept section were read without approximating any curves. */
  readonly polygonalVoid?: true;
  /** Holes cut through the profile, each an outline in world space on the profile's plane. Set only when every hole was read. */
  readonly holes?: readonly (readonly ImportPoint[])[];
  /**
   * Set when `base` is only the profile's outer bound, not its true outline: a hollow section's outside edge, a
   * rounded rectangle with its corners squared, or a rolled shape (I, L, T, U, C, Z) as the box around it. Only suitable
   * for rules that need outside dimensions alone. A solid member would overstate the material volume.
   */
  readonly outerBound?: true;
  /** Planes cutting the top off, set with `TOP_CUTS` (see `ImportTopCut`). Set only when every cut was read. */
  readonly topCuts?: readonly ImportTopCut[];
  /**
   * Planes cutting the foot off, set with `FOOT_CUTS` (or with `TOP_CUTS` when its top is cut too): as `topCuts`
   * upside down, each normal pointing down into the part that is cut off (its z below zero). Set only when every cut
   * was read.
   */
  readonly footCuts?: readonly ImportTopCut[];
  /**
   * Set when the file gives the extrusion a negative depth. IFC doesn't allow one (`Depth` is a positive length), so
   * `along` runs against the file's extrusion direction: the body as drawn, for a rule that wants to say so.
   */
  readonly negativeDepth?: true;
}

/**
 * A plane that cuts the top off an upright extrusion: what lies above it, over the plan polygon `within` (or the
 * whole footprint when absent), isn't part of the solid. A half-space clipping a wall (Revit), or one top face of a
 * brep wall (ArchiCAD) over the part of the footprint it covers.
 */
export interface ImportTopCut {
  /** A point on the plane, world space. */
  readonly point: ImportPoint;
  /** The plane's unit normal, pointing up into the part that is cut off (its z above zero). */
  readonly normal: ImportPoint;
  /** The plan polygon the cut is bounded to, world space. */
  readonly within?: readonly Vec2[];
}

/**
 * `ImportGeometry.unread` for a shape that was read exactly except that planes cut its top off. A reader gives this
 * reason only when those cuts are the one thing unread, and then puts them on the extrusion (`topCuts`), so a rule
 * that can keep a top that isn't level (a wall's body profile) may take them; every other rule refuses the shape.
 */
export const TOP_CUTS = "cut along its top";

/**
 * `ImportGeometry.unread` for a shape that was read exactly except that planes cut its foot off (a wall standing on
 * a stair or a ramp, or raised off its floor), and its top isn't cut: as `TOP_CUTS`, the cuts kept on the extrusion
 * (`footCuts`) for a rule that can keep a base that isn't level (a wall's body profile).
 */
export const FOOT_CUTS = "cut along its foot";

/**
 * `ImportGeometry.unread` for a shape that was read exactly except that its outline has holes. A reader gives this
 * reason only when the holes are the one thing unread, and then puts them on the extrusion (`holes`), so a rule
 * for a kind that can have holes may take them; every other rule refuses the shape as before.
 */
export const OUTLINE_WITH_HOLES = "an outline with holes";

/** The option an import choice carries when its product came to its class because no class is homed on it (`ObjectClassIfc.takesUnclassed`). */
export const UNCLASSED_OPTION = "unclassed";

/** What the reader understood of a product's shape. */
export interface ImportGeometry {
  readonly extrusions: readonly ImportExtrusion[];
  /** World box of everything it read (extrusions, boxes, mapped shapes). Null: no shape it could read. */
  readonly bounds: { readonly min: ImportPoint; readonly max: ImportPoint } | null;
  /** Why the shape couldn't be read exactly ("a curved surface", "a boolean cut"), when it couldn't. */
  readonly unread: string | null;
  /**
   * The reader traced the whole uncut product to one exact extrusion or a single mesh of simple
   * faces (world coordinates, ordered outwards). "extrusion": an outline of straight edges, given as
   * `extrusions[0].base` (a `circle` there is the reader's reading of many short edges, not proof of
   * one). "circle": a solid circle profile, given as `extrusions[0].circle`. The kernel still has to
   * match it to the box, prism or cylinder it would store.
   */
  readonly boxEvidence?: "extrusion" | "circle" | {
    readonly faces: readonly (readonly ImportPoint[])[];
    /**
     * The precision the file states for its model (mm), when it states one. The kernel uses it only to tell which
     * corners are on a shape's bottom or top level, capped (`MAX_LEVEL_TOLERANCE_MM`); never for sizes or places.
     */
    readonly precisionMm?: number;
  };
  /**
   * Set when the reader traced the uncut product to several separate solids (a railing's posts, rails and balusters),
   * each read on its own as `boxEvidence` reads one: its extrusion (`extrusions[0]`) or its faces, in world
   * coordinates. A piece the reader couldn't trace that way says why in `unread`. The kernel still has to match every
   * piece to a solid it stores; one that doesn't match leaves the whole product linked.
   */
  readonly pieces?: readonly ImportPiece[];
  /**
   * The product's body as triangles, when it is one free-form mesh (a triangulated or polygonal face set, a faceted
   * brep or a closed surface model, alone or through one mapped item): set only when `unread` says it is a mesh.
   * In the frame of the product's own placement (`ImportProduct.placement`), millimetres, as the file's numbers give
   * them, so the same mesh placed twice is the same triangles. The kernel keeps it as a mesh file when no exact simple
   * solid fits (`mesh-file.ts`), after checking it is one closed solid.
   */
  readonly mesh?: ImportMesh;
}

/** A product's body as triangles (`ImportGeometry.mesh`). */
export type ImportMesh =
  | {
    /** Nine numbers per triangle (three corners, x y z), mm, wound as the file winds its faces. */
    readonly triangles: readonly number[];
  }
  | {
    /** Why its faces couldn't be read as triangles ("a face that couldn't be read"): the product stays linked with it. */
    readonly unread: string;
  };

/** One solid of several in a product's shape (`ImportGeometry.pieces`). */
export interface ImportPiece {
  readonly extrusions: readonly ImportExtrusion[];
  readonly boxEvidence?: ImportGeometry["boxEvidence"];
  /** Why this piece couldn't be traced to one exact extrusion or mesh of simple faces, when it couldn't. */
  readonly unread: string | null;
}

/** An opening without a usable fill, a recess or a projection the file gives a product (`ImportProduct.features`). */
export interface ImportFeature {
  /** `empty`: an opening with no fill; `unplaced`: the fill has no readable position; `recess`: one that stops inside its host; `projection`: added to it. */
  readonly kind: "empty" | "unplaced" | "recess" | "projection";
  /** Its body's corners, in world coordinates (mm). Empty: it has no body the reader could read. */
  readonly points: readonly ImportPoint[];
  /** Its body's volume when that is one closed solid the reader measured, mm³. */
  readonly volume?: number;
  /** The file's stable id for the opening, recess or projection element (an IFC GlobalId), when it has one. */
  readonly sourceId?: string;
  /** Its Tag and ObjectType, as the file writes them. Absent: none. */
  readonly tag?: string;
  readonly objectType?: string;
  /**
   * Its body as the reader traced it, in world coordinates, when it could read every solid of it (`unread` null):
   * a rule that brings in a hole of its own (a native opening in a wall, a hole in a slab) checks it is exactly that.
   * Absent: it couldn't.
   */
  readonly extrusions?: readonly ImportExtrusion[];
}

/**
 * Where the file puts a product: its own origin and axes in the host frame,
 * and its shape's box measured along them. A part is placed by a point and a
 * turn, so a rule that writes one reads them here instead of guessing them
 * from the world box.
 */
export interface ImportPlacement {
  readonly origin: ImportPoint;
  /** Unit vectors along its own x and z axes (its y is z cross x). */
  readonly xAxis: ImportPoint;
  readonly zAxis: ImportPoint;
  /** The box of everything read of its shape, from `origin` along its own axes. Null: no shape it could read. */
  readonly bounds: { readonly min: ImportPoint; readonly max: ImportPoint } | null;
}

/** A connection point on a product (an IFC port), for the report and for joins. */
export interface ImportPort {
  readonly id: string;
  readonly name: string | null;
  readonly position: ImportPoint | null;
  /** SOURCE, SINK, SOURCEANDSINK as the file says; null when it doesn't. */
  readonly flow: string | null;
  /** Ports it is joined to in the file (their ids). */
  readonly connectedTo: readonly string[];
  /** The way it faces, out of the product: a unit vector in the host frame. Absent or null: the file doesn't say. */
  readonly direction?: ImportPoint | null;
  /** For an opening with a width: a unit vector along that width, in the host frame. Absent or null: the file doesn't say. */
  readonly across?: ImportPoint | null;
  /** What it connects to: a connector id of the service registry, as the reader maps the file's word. Absent or null: the file doesn't say. */
  readonly domain?: string | null;
  /** What it carries, in the file's own words (an IFC distribution system type), matched to a service row's IFC home. Absent or null: the file doesn't say. */
  readonly systemType?: string | null;
  /** Explicit service id within that classification. Absent if unstated, null if malformed or conflicting. */
  readonly systemKind?: string | null;
  /** The size of its opening, mm. Absent or null: the file doesn't say, or it has none. */
  readonly size?: ImportPortSize | null;
  /**
   * Numbers the file gives for a connector's own optional fields, by the connector field's name and in that field's
   * unit (the reader converts). A rule keeps the ones the connector schema takes. Absent or null: the file gives none.
   */
  readonly rated?: Readonly<Record<string, number>> | null;
  /** Public connector inputs mapped by the reader, keyed exactly as in the connector schema. */
  readonly values?: Readonly<Record<string, ParamValue>>;
}

/** A port's opening: a rectangle (its width and height) or a circle (its diameter), mm. */
export type ImportPortSize = { readonly shape: "rect"; readonly width: number; readonly height: number } | { readonly shape: "round"; readonly diameter: number };

/** The far side of a join the file states: a connection point and the product it is on. */
export interface ImportJoin {
  readonly product: ImportProduct;
  readonly port: ImportPort;
  /**
   * Set when that product has become a part: the id of the part's connector that sits at this point, or null when
   * none does (the point wasn't brought in as a connector). Absent: the product isn't a part, or hasn't converted.
   */
  readonly connector?: string | null;
}

/**
 * The parameter a value in the file is a value of, as far as the reader could tell: from a key the file writes
 * beside the value, or from the reader's own list of the standard places a parameter is written to.
 */
export interface ImportValueParameter {
  /** The parameter's stored name (`flow_rate`). */
  readonly name: string;
  /** The kind of parameter, in the words a part parameter uses (`number`, `length`, `text`, `choice`…). Open: a rule keeps the kinds it knows. */
  readonly kind: string;
  /** The unit the parameter stores a number in, as its definition names it. Absent: it names none. */
  readonly unit?: string;
  /** What a person calls it. Absent: the file doesn't say, and the property's own name stands in. */
  readonly label?: string;
}

/** One value the file names a parameter for, from a property or quantity set. */
export interface ImportValue {
  /** The set and the property it is in, as the file names them. */
  readonly set: string;
  readonly property: string;
  readonly value: ParamValue;
  /**
   * For a number: the unit `value` is in, a `@permitzip/bim-units` unit code, taken from the property's own unit,
   * else from the file's unit for that kind of measure. Absent: the file doesn't settle one, so the number is not
   * to be taken for one in any unit.
   */
  readonly unit?: string;
  readonly parameter: ImportValueParameter;
}

/** What the reader could tell of the values in one object's property and quantity sets: a product's own, or its type's. */
export interface ImportValueSets {
  /** The values the file names a parameter for, in the file's order. */
  readonly values: readonly ImportValue[];
  /** How many more property values those sets hold that the file names no parameter for (they are in `properties`, as plain values). */
  readonly unnamed: number;
}

export interface ImportProduct {
  /** The file's stable id for it (an IFC GlobalId). */
  readonly sourceId: string;
  /** The schema's entity name (`IfcWall`). */
  readonly entity: string;
  /**
   * The more general entities it also is, nearest first, as far as the reader knows them. A class whose home is one
   * of them takes the product when no class names its own entity. Absent: none.
   */
  readonly generalEntities?: readonly string[];
  /**
   * The reader says its entity is a physical element (an `IfcElement` of the building, not a space, grid, port,
   * opening or annotation). With no class homed on its entity, such a product comes in through the class that takes
   * the unclassed (`ObjectClassIfc.takesUnclassed`), when its solid matches a box. Absent: not known to be one.
   */
  readonly physical?: boolean;
  /** Present only when a generic part can be written back under its original entity and classifications. */
  readonly partExportClass?: PartExportClass;
  readonly predefinedType: string | null;
  readonly objectType: string | null;
  readonly name: string | null;
  readonly longName: string | null;
  readonly tag: string | null;
  /** The storey it sits in (its `sourceId`). */
  readonly storeyId: string | null;
  /** The storey its top is tied to, when the file states a tie separately from its base storey. */
  readonly topStoreyId?: string;
  /** Its type object (`sourceId`) and that type's name. */
  readonly typeId: string | null;
  readonly typeName: string | null;
  /** Family carried separately from the size or variant name (IfcElementType.ElementType). */
  readonly typeFamily?: string;
  /** The element whose opening it fills (doors, windows). */
  readonly hostId: string | null;
  /**
   * The opening it fills, as the file draws it: its body's corners in world coordinates (mm). Set only when it fills
   * exactly one opening, the file places that opening, and the reader could read its body. A door or window can be
   * smaller than the hole it sits in (a frame, a fitting gap): the hole is this. Absent: the file draws no such hole.
   */
  readonly filledOpening?: { readonly points: readonly ImportPoint[] };
  /** The curtain wall the file makes it part of (`IfcRelAggregates`), by `sourceId`: a door or window in it. Absent: none. */
  readonly curtainWallId?: string;
  /** Object evidence only. A single explicit IFC fill-to-void-to-host chain, independently of the importer's host choice. */
  readonly verifiedOpeningHostId?: string;
  /** Object evidence only. The reader resolved the opening's local placement chain without substituting a frame. */
  readonly measuredOpeningPlacement?: true;
  /** Object evidence only. The reader verified a single direct rectangle extrusion, including its body and profile frames. */
  readonly measuredOpeningBody?: true;
  /** How many openings the file cuts through it as separate elements (not as holes in its own outline). Absent: none. */
  readonly openings?: number;
  /**
   * What the file cuts from it or adds to it that a placed door or window cannot fill: openings, recesses and
   * projections, as separate elements. Absent: none. A model element here only holds a hole a door or window fills,
   * so these say how its body differs from the file's.
   */
  readonly features?: readonly ImportFeature[];
  /** Groups it is assigned to (distribution systems), by `sourceId`. */
  readonly groupIds: readonly string[];
  readonly geometry: ImportGeometry;
  /** Its own placement. Absent if not supplied. Null if unreadable, so even its world bounds can't be trusted. */
  readonly placement?: ImportPlacement | null;
  /**
   * Which face of its section a member's line is (top, centre or bottom), when the file says so (a file this
   * exporter wrote says it for a beam). Absent: the file doesn't say.
   */
  readonly lineFace?: VerticalJustification;
  /** Authored rotation about the line of a rectangle. Null means an invalid declaration. Verify against the body. */
  readonly lineRoll?: { readonly degrees: number; readonly lateral: LateralJustification } | null;
  /** The sender used a nominal profile. Verify the actual corners before restoring a catalogue member. */
  readonly catalogueProfile?: boolean;
  /** A verified reference line, with no solid and at most one stated section dimension. Null if claimed but unverified. */
  readonly memberAxis?: { readonly ends: readonly [ImportPoint, ImportPoint]; readonly widthMm?: number; readonly depthMm?: number } | null;
  /** A beam's stated section, distinct from its instance name or tag. */
  readonly sectionName?: string;
  /**
   * The class the file says it is, in this model's own words (a file this exporter wrote says it for an element
   * that names its class). Absent: the file doesn't say.
   */
  readonly statedClassId?: string;
  /** Property and quantity sets, by set name then property name. */
  readonly properties: Readonly<Record<string, Readonly<Record<string, ParamValue>>>>;
  /**
   * Every property set and quantity set the file gives it, its type's first, with lists, ranges, choices, tables
   * and quantities as the file writes them. A converted element keeps them (`provenance.ifcSets`); a set several
   * converted elements carry alike is stored once. Absent: the file gives none.
   */
  readonly keptSets?: readonly IfcKeptSet[];
  /** Effective IFC enum attributes, separate from property sets. The reader resolves precedence between an occurrence and its type. */
  readonly enumAttributes?: Readonly<Record<string, { readonly value: string; readonly userDefined?: string }>>;
  /** Measured occurrence attributes, by schema name and in canonical SI. Separate from property sets. */
  readonly measuredAttributes?: Readonly<Record<string, Measure>>;
  /** Other complete readings of the same source attributes, also in canonical SI. Compare each as a unit. */
  readonly measuredAttributeAlternatives?: readonly Readonly<Record<string, Measure>>[];
  /** Length properties whose units the reader settled, by set and property name. */
  readonly lengths?: Readonly<Record<string, Readonly<Record<string, Quantity<"length">>>>>;
  /** Unitless ratios the reader could establish, by set and property name. */
  readonly ratios?: Readonly<Record<string, Readonly<Record<string, Quantity<"dimensionless">>>>>;
  /** Other measured properties with settled units, in canonical SI, separate from raw values. */
  readonly measuredProperties?: Readonly<Record<string, Readonly<Record<string, Measure>>>>;
  /**
   * The values on its type object that the file names a parameter for, kept apart from its own (`properties` merges
   * the two). Every product of one type carries the same. Absent or null: it has no type, or the type has no sets.
   */
  readonly typeValues?: ImportValueSets | null;
  /** The values on the product itself that the file names a parameter for. Absent or null: it has no sets of its own. */
  readonly ownValues?: ImportValueSets | null;
  /** Overall width and height the file states (doors and windows carry them). */
  readonly overall: { readonly width: number | null; readonly height: number | null };
  readonly material: string | null;
  /** The file's stored material key, distinct from the label of an IFC material. */
  readonly materialId?: string;
  /** Sizing stated separately from the geometry of a run. The diameter is nominal, in model millimetres. */
  readonly runSizing?: {
    readonly nominalMm?: number;
    /** Validated trade type and size of a round run whose body ends at the physical faces of bends. */
    readonly tradeSize?: Extract<RunSize, { tradeSizeMm: number }>;
    readonly material?: string;
    readonly materialId?: string;
    readonly spec?: string;
  };
  readonly ports: readonly ImportPort[];
  /**
   * The products the file makes it of (`IfcRelAggregates`), by `sourceId`, in the file's order: a roof's slabs, a
   * stair's flights and landings. Set only on a roof or a stair that has no shape of its own. Absent: none.
   */
  readonly parts?: readonly string[];
  /**
   * A fitting's make as the file names it (the library family's id) and the values of its settings, each with the
   * setting it is of (`parameter.name` is the family's key, `parameter.unit` the unit it stores a number in). Absent:
   * the file names no make.
   */
  readonly fittingMake?: { readonly family: string; readonly values: readonly ImportValue[] };
  /**
   * The material layer build-up the file gives it (`IfcMaterialLayerSetUsage` or `IfcMaterialLayerSet`), its own or
   * its type's. Absent: the file gives it none (or another kind of material).
   */
  readonly materialLayers?: ImportMaterialLayers;
  /**
   * The one plain material the file makes all of it of (an `IfcMaterial`, or a profile set of one), its own or its
   * type's. Absent: it has layers, a list of materials, or none.
   */
  readonly oneMaterial?: ImportMaterial;
}

/** One layer of a build-up as the file gives it. */
export interface ImportMaterialLayer extends ImportMaterial {
  readonly thicknessMm: number;
  /** The file says the layer is ventilated (an air gap). */
  readonly ventilated?: true;
  /** The layer's category as the file writes it (IFC4 `Category`: `LoadBearing`, `Insulation`, `Finish`, …). */
  readonly category?: string;
}

/**
 * A build-up as the file gives it: its layers in the file's order and, when the file places them (a usage), the
 * way they run and where they start. Lengths in mm; directions in the plan frame.
 */
export interface ImportMaterialLayers {
  /** The layer set's own name (`LayerSetName`). Null: the file names none. */
  readonly name: string | null;
  /** Whose association it came from: the product's own, or its type's. */
  readonly from: "occurrence" | "type";
  readonly layers: readonly ImportMaterialLayer[];
  /**
   * Where the layers lie (`IfcMaterialLayerSetUsage`). Null: the file gives the layers without saying which way
   * they run, so which face the first is on is unknown.
   */
  readonly usage: {
    /** The axis of the product's own placement the layers run across (`AXIS2` for a wall, `AXIS3` for a slab). */
    readonly direction: string;
    /** 1: the layers are built up along the axis; -1: against it. */
    readonly sense: 1 | -1;
    /** The file's offset of the first layer's face from the product's reference line or plane. */
    readonly offsetMm: number;
    /** The way the layers are built up, a unit vector in the plan frame (the axis, turned by the sense). */
    readonly towards: ImportPoint;
    /** The first layer's outer face, as a distance along `towards`. */
    readonly startMm: number;
    /** How far the product's body reaches along `towards`, nearest and furthest. Null: it has no body to measure. */
    readonly body: { readonly lo: number; readonly hi: number } | null;
  } | null;
  /** Why the build-up can't be read as layers (a layer whose thickness isn't a number). Absent: it can. */
  readonly unread?: string;
}

export interface ImportStorey {
  readonly sourceId: string;
  readonly name: string;
  /** Floor elevation in the host frame, mm. */
  readonly elevationMm: number;
}

/**
 * What the file says of a group that is a served-from link: one of its members feeds the others. A reader fills it
 * from wherever its format keeps these; a value the file doesn't give is null (or empty).
 */
export interface ImportGroupLink {
  /** The network it belongs to, as the file names it (a network adapter's id). */
  readonly adapter: string | null;
  /** What kind of link the file calls it (a link role). */
  readonly role: string | null;
  /** The member that feeds the others, by `sourceId`. Null: the file doesn't say which one does. */
  readonly sourceId: string | null;
  /** The output of that member the link leaves from, in the member's own words. */
  readonly sourcePort: string | null;
  /** The numbered positions it takes on that member. Empty: none, or the file doesn't say. */
  readonly positions: readonly number[];
  /**
   * Which connector of each member it serves, by the member's `sourceId`, in the source model's own words (a
   * connector id). Absent: the file doesn't say; a member with one connector of the link's kind needs none.
   */
  readonly memberConnectors?: Readonly<Record<string, string>>;
  /** The same, as the id of the member's port in the file (`ImportPort.id`): preferred, since a port's connector id is made on import. Absent: the file doesn't say. */
  readonly memberPorts?: Readonly<Record<string, string>>;
}

/** A group in the file (an IFC distribution system, a zone): what it is, in the file's own words, and what it holds. */
export interface ImportGroup {
  readonly sourceId: string;
  readonly entity: string;
  readonly name: string | null;
  readonly predefinedType: string | null;
  readonly objectType: string | null;
  /** Its own property sets, by set name then property name, as a product's are. Absent: none. */
  readonly properties?: Readonly<Record<string, Readonly<Record<string, ParamValue>>>>;
  /**
   * The numbers among `properties` whose unit the reader could work out from the file, in SI base units (a current
   * in amperes, a length in metres), by set name then property name. A rule converts one to the unit of the field
   * it fills. Absent: none.
   */
  readonly quantities?: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** What the file assigns to it, by `sourceId`, in the file's order (products, and whatever else the file groups). Absent: the reader doesn't say. */
  readonly memberIds?: readonly string[];
  /** Set when the file says the group is a served-from link. */
  readonly link?: ImportGroupLink;
  /** What the file says the group is in this model's own words (a MutinyBIM export writes them). Absent: it doesn't say. */
  readonly stated?: ImportGroupStated;
}

/** A group's kind as the file names it in this model's own words, each null when the file doesn't say. */
export interface ImportGroupStated {
  /** The registered system kind it is (a service row's id). */
  readonly systemKind: string | null;
  /** The class it is, with the values the class's fields take from its property sets. */
  readonly classId: string | null;
  /** Source-declared size bands. The planner withholds them unless this exact group was reviewed. */
  readonly pipeSlopeBands?: NonNullable<PipeDesign["slopes"]>;
}

export interface ImportSource {
  /** What the elements remember they came from (`provenance.source`): the linked model version. */
  readonly id: string;
  /** The model's name and disciplines, for the report's words ("Main St – Acme"). */
  readonly label: string;
  readonly disciplines: readonly string[];
  readonly storeys: readonly ImportStorey[];
  readonly groups: readonly ImportGroup[];
  readonly products: readonly ImportProduct[];
  /** Products the reader could not read. A class hint puts a skipped occurrence on its usual report line. */
  readonly unreadable: readonly {
    readonly entity: string;
    readonly count: number;
    readonly reason: string;
    readonly classHint?: Pick<ImportProduct, "predefinedType" | "objectType" | "generalEntities">;
  }[];
  /** Bounded product details from readers that opt in to an object receipt, even when none were unreadable. */
  readonly unreadableObjects?: readonly ImportUnreadableObject[];
  /** Duplicate ids across all product occurrences, including ones omitted from the bounded receipt. */
  readonly duplicateSourceIds?: readonly string[];
}

interface ImportObjectIdentity {
  readonly sourceId: string;
  readonly entity: string;
  readonly name: string | null;
}

export interface ImportUnreadableObject extends ImportObjectIdentity {
  readonly outcome: "unreadable";
  readonly reason: string;
}

export type ImportFieldValue =
  | { readonly kind: "length"; readonly value: number; readonly unit: Extract<UnitFor<"length">, "mm"> }
  | { readonly kind: "angle"; readonly value: number; readonly unit: Extract<UnitFor<"angle">, "deg"> }
  | { readonly kind: "boolean"; readonly value: boolean }
  | { readonly kind: "global-id"; readonly value: string };
export interface ImportFieldCheck {
  readonly label: string;
  readonly sourceField: string;
  readonly outcome: "preserved" | "changed" | "unread" | "not-carried";
  readonly sourceValue: ImportFieldValue | null;
  readonly branchValue: ImportFieldValue | null;
}

export type ImportFieldProbe = Pick<ImportFieldCheck, "label" | "sourceField" | "sourceValue">
  & (
    | { readonly kind: "wall-thickness" }
    | { readonly kind: "flag"; readonly key: string }
    | { readonly kind: "opening-host" }
    | { readonly kind: "opening-centre"; readonly axis: "x" | "y" }
    | { readonly kind: "opening-bottom" }
    | { readonly kind: "opening-width-axis" }
  );

export type ImportObjectEvidenceRow = ImportUnreadableObject | (ImportObjectIdentity & (
  | {
    readonly outcome: "converted";
    readonly elementId: ElementId;
    readonly classLabel: string;
    readonly ambiguousSource?: true;
    readonly fieldChecks?: readonly ImportFieldCheck[];
    /** Separate from the original field checks so older report consumers may ignore angle values. */
    readonly openingGeometryChecks?: readonly ImportFieldCheck[];
  }
  | { readonly outcome: "linked"; readonly reason: string }
));

export interface ImportObjectEvidence {
  /** Number of product occurrences in scope, including the ones not shown. Not a count of created records. */
  readonly total: number;
  readonly rows: readonly ImportObjectEvidenceRow[];
  /** Exact authority branch head produced by the import, not a browsing permission. */
  readonly landing?: { readonly modelId: string; readonly revision: number };
}

/** One class's line in the report. */
export interface ImportClassLine {
  readonly classId: string | null;
  /** What a person calls them ("Walls"; the file's entity name when no class knows it). */
  readonly label: string;
  readonly converted: number;
  /** Stayed on the linked model, by reason in plain words. */
  readonly linked: readonly { readonly reason: string; readonly count: number }[];
}

export interface IfcImportReport {
  readonly source: { readonly id: string; readonly label: string; readonly disciplines: readonly string[] };
  readonly converted: number;
  readonly stayLinked: number;
  /** New levels made for storeys no level matched. */
  readonly levelsAdded: readonly string[];
  readonly classes: readonly ImportClassLine[];
  /** Joins between converted parts the file had and the model couldn't make, and other things to look at. */
  readonly notes: readonly string[];
  /** One sentence: "Converted 412 walls, 96 doors, 38 rooms. Left 4 roofs, 6 stairs as the linked model." */
  readonly summary: string;
  /** A bounded receipt for a finished proposal. Older reports do not have one. */
  readonly objectEvidence?: ImportObjectEvidence;
  /** Source-declared slope criteria. A planned criterion is not a landed record or engineering approval. */
  readonly pipeSlopeReview?: {
    readonly total: number;
    readonly groups: readonly ImportPipeSlopeReviewRow[];
  };
}

export interface ImportPipeSlopeReviewRow {
  readonly sourceGroupId: string;
  readonly name: string;
  readonly bands: NonNullable<PipeDesign["slopes"]>;
  readonly status: "not_reviewed" | "planned" | "not_planned";
}

/** What an import writes: every record new, each carrying `provenance`. */
export interface IfcImportPlan {
  readonly records: readonly BimElement[];
  /** Source ids that converted, by the element id they became. */
  readonly converted: ReadonlyMap<string, ElementId>;
  /** Source ids that stayed linked, by the first reason the planner gave. Only when collectLinkedReasons is requested. */
  readonly linked?: ReadonlyMap<string, string>;
  readonly report: IfcImportReport;
  /** Candidate receipt for the lander. A converted candidate is not yet a landed object. */
  readonly objectEvidence?: ImportObjectEvidence;
  /** Source measurements to compare against the landed candidate, only for receipt rows that support them. */
  readonly fieldProbes?: ReadonlyMap<ElementId, readonly ImportFieldProbe[]>;
  /**
   * The mesh files the records name, by digest (`sha384:<hex>`): the caller stores every one before the records
   * land, so no part names a file that isn't kept. Only with `PlanImportOptions.meshFiles`.
   */
  readonly meshFiles?: ReadonlyMap<string, Uint8Array>;
}

/** What a rule writes for one product. */
export type ImportRuleResult =
  | {
      readonly ok: true;
      readonly records: readonly BimElement[];
      /** Its parts (`ImportProduct.parts`) these records are made of: they come in with it, not on their own. */
      readonly madeOf?: readonly string[];
      /**
       * Records hosted in its own record (the last of `records`) that the file draws as elements of their own with no
       * class here (a wall's openings nothing fills): planned right after it, each with its own provenance. Absent: none.
       */
      readonly hosted?: readonly BimElement[];
    }
  | { readonly ok: false; readonly reason: string };

/** A 2D outline helper's answer. */
export type PlanOutline = readonly Vec2[];
