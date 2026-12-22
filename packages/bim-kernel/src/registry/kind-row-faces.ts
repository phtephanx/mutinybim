import type { StoryRead } from "../story-reads";
import type { UnitSystem } from "../display-units";
import type { ViewCategory } from "../documents";
import type { ViewGraphicsHints } from "../layout/view-graphics-point";
import type { SolidRole } from "../drawing/solids";
import type { Tilt } from "../geometry";
import type { RunPoint, RunSize } from "../routing/types";
import type { BimElement, ConnectorRef, ElementId, Vec2 } from "../types";
import { REGISTRY_ID_MAX_LENGTH, REGISTRY_ID_PATTERN } from "../ids";
import { PARAM_TEXT_LONG_MAX } from "../text-limits";

/**
 * Three element kind row faces added in contract 1.10.0, on
 * `ElementKindItem` (`registry/element-kind-point.ts`), so drawing, tags,
 * selection and view mapping read a kind's row instead of a kind case.
 */

type Elements = Readonly<Record<string, BimElement>>;

/** What plans draw for one record: a symbol (a `SYMBOL_POINT` id) at its anchor, turned and scaled. */
export interface KindSymbol {
  readonly symbolId: string;
  readonly at: Vec2;
  readonly rotationDeg: number;
  /** Model mm across; absent: the symbol's own size. */
  readonly sizeMm?: number;
}

/** Where a click selects one record, in plan model mm. `background: true` keeps broad terrain/surface hulls behind foreground parts, pipes, and smaller zones (still reachable via Tab cycling). */
export type KindPickShape =
  | { readonly form: "segment"; readonly a: Vec2; readonly b: Vec2; readonly halfWidthMm: number; readonly background?: boolean }
  | { readonly form: "point"; readonly at: Vec2; readonly radiusMm: number; readonly background?: boolean }
  | { readonly form: "outline"; readonly points: readonly Vec2[]; readonly background?: boolean };

/** Plan symbol for one record, or null when it draws no symbol (its shape is drawn instead). */
export type KindSymbolFace = (el: BimElement, elements: Elements) => KindSymbol | null;

/** The default tag text for this record, or null. Older callers can omit the model's display units. */
export type KindTagTextFace = (el: BimElement, elements: Elements, unitSystem?: UnitSystem) => string | null;

/** Where a click picks one record, or null when it can't be picked in plan. */
export type KindPickShapeFace = (el: BimElement, elements: Elements) => KindPickShape | null;

/** How a text sits on its point: the point is its start, middle or end. Absent: start. */
export type PlanTextAnchor = "start" | "middle" | "end";

/**
 * Contract 1.11.0: what plans draw for one record as model-space lines,
 * fills, texts and tag places (a run's two edges and centre line, a wall's
 * faces and layer hatch, a door's swing). Plans read the row instead of a
 * kind case.
 *
 * `dash` names a line pattern (`solid`, `dashed`, `hidden`, `center`,
 * `phantom`, `dotted`); a name plans don't know draws solid. Text heights are
 * the printed cap height in paper mm, whatever the scale. A `tag_place` with
 * `text` is the record's own label: a plan prints it unless the view hides
 * tags or the record carries a tag of its own.
 */
export type PlanGraphic =
  | { readonly form: "line"; readonly a: Vec2; readonly b: Vec2; readonly pen: PlanPen; readonly dash?: string; readonly tone?: PlanTone }
  | { readonly form: "polyline"; readonly points: readonly Vec2[]; readonly closed: boolean; readonly pen: PlanPen | "none"; readonly dash?: string; readonly fill?: string; readonly tone?: PlanTone }
  /** An axis-aligned box about `center`, `size` across (a unit's outline). */
  | { readonly form: "rect"; readonly center: Vec2; readonly size: Vec2; readonly pen: PlanPen }
  | { readonly form: "arc"; readonly center: Vec2; readonly radiusMm: number; readonly startDeg: number; readonly sweepDeg: number; readonly pen: PlanPen; readonly dash?: string }
  | {
      readonly form: "text";
      readonly at: Vec2;
      readonly text: string;
      readonly heightMm: number;
      readonly rotationDeg: number;
      readonly anchor?: PlanTextAnchor;
      readonly bold?: boolean;
      /** Nudged this far on paper after placing, in paper mm, y down (a second line under a label). */
      readonly paperOffsetMm?: Vec2;
    }
  | {
      readonly form: "tag_place";
      readonly at: Vec2;
      readonly rotationDeg: number;
      /** The label printed here. Absent: a place only. */
      readonly text?: string;
      /** What the tag hangs on: the run's centre (`centerline_mid`) or the record's insertion point. Absent: insertion. */
      readonly ref?: "centerline_mid" | "insertion";
      /** Absent: 2.5. */
      readonly heightMm?: number;
      readonly anchor?: PlanTextAnchor;
      readonly bold?: boolean;
    };

/** `halftone`: printed screened whatever the view's own tone (work seen beyond, a run below the ceiling in a ceiling plan). Absent: the view's tone. */
export type PlanTone = "halftone";

/** Line weights a plan picks from; the view template maps them to widths. */
export type PlanPen = "thin" | "medium" | "wide" | "cut";

export interface PlanGraphicsContext {
  readonly elements: Elements;
  /** Model display units for automatic labels; omitted by older callers. */
  readonly unitSystem?: UnitSystem;
  /** The view's scale denominator (100 for 1:100). */
  readonly scale: number;
  readonly levelId: string;
  /** The view's detail level: coarse draws runs as one line. */
  readonly detail: "coarse" | "medium" | "fine";
  /** What is being drawn: a plan `view` (tags at points come from tag annotations) or the one-sheet `sheet` printout, which labels every point record itself. */
  readonly drawing: "view" | "sheet";
  /** A ceiling plan: looking up at the ceiling, so what runs below it is seen beyond. */
  readonly lookingUp: boolean;
  /** The view's discipline id when set. */
  readonly discipline?: string;
  /**
   * The drawing view's add-on settings (`ViewProps` as resolved through its
   * template), passed through as stored: a pack's face reads only the record
   * under its own `hintsKey` (`ViewGraphicsHints`); the kernel never reads
   * inside. Absent when no view is being drawn (the one-sheet printout).
   */
  readonly viewHints?: ViewGraphicsHints;
  /** The connector end joined to `ref`, or null when nothing is connected there. */
  connectedTo(ref: ConnectorRef): ConnectorRef | null;
}

/** Plan graphics for one record, or null to fall back to the symbol / outline the view draws today. */
export type KindPlanGraphicsFace = (el: BimElement, ctx: PlanGraphicsContext) => readonly PlanGraphic[] | null;

/** One 2D primitive in a section or elevation view, in section coordinates (`u` along cut, `z` elevation, mm), with optional depth along view direction for back-to-front masking. */
export interface SectionGraphic {
  readonly graphic: PlanGraphic;
  /** Depth from the section cut plane along `look` in mm; larger values paint first so nearer layers mask farther ones. */
  readonly depthMm?: number;
}

export interface SectionGraphicsContext {
  readonly elements: Elements;
  /** The view's scale denominator (48 for 1/4" = 1'-0"). */
  readonly scale: number;
  readonly detail: "coarse" | "medium" | "fine";
  /** The view's baseline floor elevation in mm. */
  readonly floorMm: number;
  /** Origin of the section cut line on plan (model mm). */
  readonly cutStart: Vec2;
  /** Unit vector along the section cut line (`u` axis). */
  readonly axis: Vec2;
  /** Unit vector pointing into the section viewing depth (+depth). */
  readonly look: Vec2;
  /** Far clip depth beyond the cut plane in model mm. */
  readonly depthMm: number;
}

/** Section/elevation graphics for one record in `(u, z)` coordinates, or null to fall back to projected 3D solid geometry. */
export type KindSectionGraphicsFace = (el: BimElement, ctx: SectionGraphicsContext) => readonly SectionGraphic[] | null;

/**
 * Contract 1.11.0: a record's body, for sections, 3D views and plan hiding,
 * as a shape the kernel builds (world mm, z above project zero). A kind with
 * this face has a body: its plan linework hides under what is above it and
 * fills when a plan is shaded.
 *
 * A plan cuts the building at its cut plane and looks one way from it (down
 * for a floor plan, up for a ceiling plan). Only the portion of a building
 * body on the visible side of the plane hides linework and contributes fill.
 * A body wholly beyond the cut hides nothing. A body crossing the plane
 * includes its section at the cut. Services and equipment stay whole.
 */
export type KindSolidShape =
  /** A straight run of one cross-section from `a` to `b`. `sizeMm`: its nominal width (single-line cut markers). */
  | { readonly form: "run"; readonly a: RunPoint; readonly b: RunPoint; readonly size: RunSize; readonly sizeMm: number; readonly category: ViewCategory; readonly role: KindSolidRole }
  /** An upright prism over a convex plan outline, from `z0` to `z1`. */
  | { readonly form: "prism"; readonly outline: readonly Vec2[]; readonly z0: number; readonly z1: number; readonly category: ViewCategory; readonly role: KindSolidRole }
  /** Several upright prisms as one body (a wall left in blocks round its openings, a stepped footing). A tilted bottom or top is a sloped plane through `z0` / `z1` (a pitched roof). */
  | { readonly form: "prisms"; readonly blocks: readonly { readonly outline: readonly Vec2[]; readonly z0: number; readonly z1: number; readonly tilt0?: Tilt; readonly tilt1?: Tilt; readonly finishRole?: "body" | "accessory" }[]; readonly category: ViewCategory; readonly role: KindSolidRole }
  /**
   * An indexed triangle mesh in world millimetres (`positionsMm`: flat `[x0, y0, z0, ...]`, `indices`: triangle triples, optional `uvs` `[u0, v0, ...]` and `materialId`).
   * `convex` (1.14.0, optional): the same body as convex pieces that fill it once, for clash and clearance checks. A mesh without them
   * has no exact body for those checks: a concave mesh's hull would fill its hollows (a double tee's troughs), so a check leaves it to the record's own box.
   */
  | { readonly form: "mesh"; readonly positionsMm: readonly number[]; readonly indices: readonly number[]; readonly uvs?: readonly number[]; readonly materialId?: string; readonly convex?: readonly ConvexLoft[]; readonly category: ViewCategory; readonly role: KindSolidRole };

/**
 * One convex piece of a body, world mm: the hull of two rings of the same convex section, one at each end of a
 * straight sweep (`r0[i]` sweeps to `r1[i]`). A swept profile split into convex sections is its pieces exactly.
 */
export interface ConvexLoft {
  readonly r0: readonly RunPoint[];
  readonly r1: readonly RunPoint[];
}

/** Plan bounding box of a queryable surface, in model millimetres. */
export interface SurfaceBoundsMm {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** Local surface gradient at a plan point (rise per unit run along +X and +Y, plus slope magnitude). */
export interface SurfaceSlope {
  readonly riseX: number;
  readonly riseY: number;
  readonly magnitude: number;
}

/**
 * A stretch of a straight plan line over which a surface's height runs straight
 * from one end to the other. Distances are from the start of the line, in mm.
 */
export interface SurfaceProfilePiece {
  readonly fromMm: number;
  readonly toMm: number;
  readonly fromElevationMm: number;
  readonly toElevationMm: number;
  /** Faces of the same surface disagree here. Heights follow point-query order for display only. */
  readonly conflicting?: true;
}

/** Elevation and slope evaluator returned by a kind row's `surfaceQuery` face for one record. */
export interface SurfaceEvaluator {
  /** Model elevation at plan point `(x, y)` in mm, or null when outside the surface. */
  elevationAt(x: number, y: number): number | null;
  /** Optional local surface slope at `(x, y)`, or null when outside or unavailable. */
  slopeAt?(x: number, y: number): SurfaceSlope | null;
  /**
   * Optional: the whole surface along the straight plan line from `a` to `b`, in any order. Where two pieces
   * overlap the first is used, as `elevationAt` would, and a stretch no piece covers has no surface.
   */
  profileAlong?(a: Vec2, b: Vec2): readonly SurfaceProfilePiece[];
  /** Plan bounding box in model mm, for fast spatial rejection. */
  boundsMm(): SurfaceBoundsMm;
}

/** One sampled point on a queryable surface. */
export interface SurfaceSample {
  readonly elementId: ElementId;
  readonly kind: string;
  readonly xMm: number;
  readonly yMm: number;
  readonly elevationMm: number;
  readonly slope?: SurfaceSlope;
  /** Cumulative distance along the sampled path in mm (present on path samples). */
  readonly stationMm?: number;
}

/** Surface query face for one record, or null when the record has no queryable surface. */
export type KindSurfaceQueryFace = (el: BimElement, elements: Elements) => SurfaceEvaluator | null;

/** How a body shades (`drawing/solids.ts` `SolidRole`): building services, building fabric, or a piece of equipment. */
export type KindSolidRole = SolidRole;

export interface KindSolidContext {
  readonly elements: Elements;
  /** The drawing's floor, for records that carry no elevation of their own. */
  readonly floorMm: number;
  /**
   * True when the body is written to a file (an IFC export): the whole body, with nothing a 3D view
   * leaves out to stay quick or uncluttered (a record it hides behind another, faces past a view's cap).
   * Absent: the body is for a view.
   */
  readonly whole?: boolean;
}

/** A record's body, or null when this one has none (a zero-length run). */
export type KindSolidFace = (el: BimElement, ctx: KindSolidContext) => KindSolidShape | null;

/** What `create_element` hands a kind's `create` face: where to draw it and what the person chose. Lengths in mm. */
export interface KindCreateInput {
  readonly id: string;
  readonly levelId: string;
  readonly placement:
    | { readonly kind: "point"; readonly position: Vec2; readonly rotationDeg: number }
    | { readonly kind: "line"; readonly start: Vec2; readonly end: Vec2 }
    /**
     * Contract 1.14.0: a plan path through every point, in order (a cornice round a facade, a run with many corners),
     * for a kind that lists `"polyline"`. `closed`: the path runs from its last point back to its first, which is not
     * repeated. Each point is rounded to 0.1 mm and no two neighbours are the same point. Peers advertising
     * `elements:create_polyline` only.
     */
    | { readonly kind: "polyline"; readonly points: readonly Vec2[]; readonly closed: boolean }
    | { readonly kind: "area"; readonly outline: readonly Vec2[]; readonly holes: readonly (readonly Vec2[])[] };
  readonly typeId?: string;
  readonly values?: Readonly<Record<string, number | string | boolean>>;
  readonly size?: { readonly thicknessMm?: number; readonly heightMm?: number; readonly widthMm?: number; readonly depthMm?: number };
  readonly label?: string;
}

/** Report a direct dependency. For a lookup of the next storey, include
 * its base and rise so adding a new intermediate storey invalidates a preview. */
export type TrackKindRead = (id: string, span?: Omit<StoryRead, "topId">) => void;

/** Placements a kind can be drawn with. */
export const KIND_CREATE_PLACEMENTS = ["point", "line", "polyline", "area"] as const;

/**
 * Contract 1.14.0: a value `create_element` / `create_elements` hands `make` whose text may be longer than the 400
 * characters (`PARAM_TEXT_DEFAULT_MAX`) every other value holds: a section's outline through many corners, as text.
 * `maxLength` is the most characters it holds, from 1 to `PARAM_TEXT_LONG_MAX` (the ceiling a part parameter's
 * `maxLength` has). A value over 400 characters goes only to peers advertising `elements:create_long_values`.
 */
export interface KindCreateValueDef {
  readonly maxLength: number;
}

/**
 * Contract 1.11.0: how `create_element` / `create_elements` make one record
 * of an add-on kind. `make` returns the whole record (the command stamps its
 * id and revision fields) or a refusal in words. For both operations, call
 * `trackRead` for other records used to validate the result so a candidate
 * cannot be reused after those records change.
 */
export interface KindCreateFace {
  readonly placements: readonly (typeof KIND_CREATE_PLACEMENTS)[number][];
  /**
   * Contract 1.14.0, optional: the values `make` reads that may hold more than 400 characters, by key, each with
   * its own `maxLength`. The kernel checks each value against its own limit before `make` runs; every value not
   * listed holds 400. Declare only a value that needs it.
   */
  readonly values?: Readonly<Record<string, KindCreateValueDef>>;
  make(input: KindCreateInput, elements: Elements, trackRead?: TrackKindRead): BimElement | { readonly refused: string };
  /**
   * Optional: how `set_element_placement` moves a saved record on its own level. It gets the record as stored and
   * the new plan placement, and returns the record moved and checked by the kind's own rules against what that record
   * keeps (an imported riser count, a path drawn through several points), or a refusal in words. The command keeps the
   * record's id, level, zone, group, phases and source. Absent: the kind's records are not moved this way.
   */
  relocate?(saved: BimElement, placement: KindCreateInput["placement"], elements: Elements, trackRead?: TrackKindRead): BimElement | { readonly refused: string };
}

/** A record-level statement for read-only move checks, not drawing or export.
 * Absent/null is no evidence. A reference is an analysis input, not a body;
 * an unresolved result supplies a specific refusal without inventing a bound.
 * A provider must return null or unresolved for future or malformed records. */
export type KindMoveObstacleFace = (el: BimElement, elements: Elements) =>
  | { readonly mode: "reference"; readonly reason: string }
  | { readonly mode: "unresolved"; readonly reason: string }
  | null;

/** Problems with the faces on one row (pack conformance), in words. */
export function kindRowFaceProblems(kind: string, row: { readonly symbol?: unknown; readonly tagText?: unknown; readonly pickShape?: unknown; readonly planGraphics?: unknown; readonly sectionGraphics?: unknown; readonly solid?: unknown; readonly displaySupplement?: unknown; readonly moveObstacle?: unknown; readonly surfaceQuery?: unknown; readonly ifcPredefinedType?: unknown; readonly create?: unknown }): string[] {
  const out: string[] = [];
  for (const face of ["symbol", "tagText", "pickShape", "planGraphics", "sectionGraphics", "solid", "displaySupplement", "moveObstacle", "surfaceQuery", "ifcPredefinedType"] as const) {
    if (row[face] !== undefined && typeof row[face] !== "function") out.push(`element kind ${kind}: ${face} must be a function`);
  }
  if (row.create !== undefined) out.push(...createFaceProblems(kind, row.create));
  return out;
}

function createFaceProblems(kind: string, face: unknown): string[] {
  if (typeof face !== "object" || face === null) return [`element kind ${kind}: create must say how to draw one (placements and make)`];
  const out: string[] = [];
  const placements: unknown = (face as { placements?: unknown }).placements;
  if (!Array.isArray(placements) || placements.length === 0) out.push(`element kind ${kind}: create names no placement (point, line, polyline or area)`);
  else for (const p of placements) if (!(KIND_CREATE_PLACEMENTS as readonly unknown[]).includes(p)) out.push(`element kind ${kind}: create placement "${String(p)}" must be point, line, polyline or area`);
  if (typeof (face as { make?: unknown }).make !== "function") out.push(`element kind ${kind}: create.make must be a function`);
  const relocate: unknown = (face as { relocate?: unknown }).relocate;
  if (relocate !== undefined && typeof relocate !== "function") out.push(`element kind ${kind}: create.relocate must be a function`);
  out.push(...createValuesProblems(kind, (face as { values?: unknown }).values));
  return out;
}

function createValuesProblems(kind: string, values: unknown): string[] {
  if (values === undefined) return [];
  if (typeof values !== "object" || values === null || Array.isArray(values)) return [`element kind ${kind}: create.values must map each value's key to { maxLength }`];
  const out: string[] = [];
  for (const [key, def] of Object.entries(values)) {
    if (key.length > REGISTRY_ID_MAX_LENGTH || !REGISTRY_ID_PATTERN.test(key)) {
      out.push(`element kind ${kind}: create.values key "${key}" must be a value key (zz.section, material.layer_set)`);
      continue;
    }
    const max: unknown = typeof def === "object" && def !== null ? (def as { maxLength?: unknown }).maxLength : undefined;
    if (typeof max !== "number" || !Number.isInteger(max) || max < 1 || max > PARAM_TEXT_LONG_MAX) {
      out.push(`element kind ${kind}: create.values["${key}"].maxLength must be a whole number of characters from 1 to ${PARAM_TEXT_LONG_MAX}`);
    }
  }
  return out;
}

/** The most characters `key`'s text may hold when `create_element` makes a record of a kind with this create face: what the face declares, else `fallback`. */
export function kindCreateValueMax(face: Pick<KindCreateFace, "values"> | undefined, key: string, fallback: number): number {
  const values = face?.values;
  return values !== undefined && Object.hasOwn(values, key) ? values[key]!.maxLength : fallback;
}
