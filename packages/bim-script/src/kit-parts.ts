import {
  BUILTIN_SERVICES,
  BUILTIN_SYSTEM_KIND_IDS,
  CLEARANCE_FACES,
  FormulaError,
  SERVICE_LINE_CODE_POINT,
  activeServiceRegistry,
  builtinPartTypes,
  clearancePurposeTable,
  connectorDomainSchema,
  type ServiceConnector,
  PART_CATEGORIES,
  evaluateFormula,
  parseFormula,
  partConnectorServiceProblems,
  partConnectorWarnings,
  partDefinition,
  paramValue,
  partModelSchema2,
  partTypeDefinitionSchema,
  partTypeIssues,
  previewPartReloadImpact,
  type PartReloadImpact,
  type ClearanceZone,
  type ConnectorDisposition,
  type ConnectorRole,
  planeFrame,
  rawServiceLabel,
  refreshBuiltinPartTypes,
  resolveGeometry,
  sizeNameCollision,
  localBounds,
  orientedExtrusionFrame,
  simplePrismRing,
  type ImportedBodyRef,
  type LibraryEntry,
  type RefreshBuiltinPartTypesOptions,
  type RefreshBuiltinPartTypesResult,
  type PartConnector,
  type PartFeature2,
  type PartHostingMode,
  type PartModel2,
  type PartModel3,
  type PartPosition,
  type PartProfile,
  type PartSymbol,
  type PartTypeDefinition,
  type PlaneAxis,
  type ReferencePlane,
  type Sketch,
  type SymbolPrimitive,
} from "@permitzip/bim-kernel";
import { activePackSet } from "@permitzip/bim-kernel/packs";
import { measureIn, type Measure } from "@permitzip/bim-units";
import {
  COOLING_TABLE_SOURCE_PARAM,
  DEHUMIDIFICATION_SETPOINT_PARAM,
  HVAC_HEATING_TYPES,
  HVAC_RATING_PARAMS,
  HVAC_RATING_PARAM_DEFS,
  SELECTION_BASIS_PARAM_DEFS,
  buildCoolingCapacityTables,
  coolingStageAirflowParam,
  unitAirPath,
  type UnitAirPath,
  type UnitAirPathSpec,
  type CoolingCapacityStageSpec,
  type CoolingCapacityTableSpec,
  type CoolingModeTableSpec,
  type HvacHeatingType,
  ENERGY_CODE_EXCEPTION_ID,
  ENERGY_CODE_INPUT_DEFS,
  ENERGY_CODE_PARAM_DEFS,
  ENERGY_CODE_PARAMS,
  energyCodeValueIssue,
  type ECONOMIZER_RELIEFS,
  statedEconomizerType,
  type ECONOMIZER_TYPES,
  type FAN_VOLUME_CONTROLS,
  type HighLimitType,
  type HvacEquipmentClass,
  type SYSTEM_ZONINGS,
} from "@permitzip/bim-pack-thermal";
import { ScriptRunError, type ScriptContext } from "./context";
import { previewParameterDefinitions } from "./kit-part-parameter-review";
import { partConnectorAt, partPlacement } from "./kit-part-reads";
import { assertKnownOptions, knownOptionKeys } from "./option-keys";
import { onWorking, onWorkingIfAny } from "./working";

export type { PartParameterReview, PartParameterReviewRow, PartParameterReviewSpec, PartParameterSide } from "./kit-part-parameter-review";
export type { PartConnectorRead, PartPlacementRead, PlanPointRead } from "./kit-part-reads";

/**
 * `parts`: the kit's part helpers. A script builds one size of a part and
 * gets the kernel's own part-type definition back, checked with the kernel's
 * own rules, so a refusal is in the kernel's words.
 *
 * Every body is a feature of the part's solid program (part model schema 2):
 * profiles (rectangles with filleted or chamfered corners, circles, any
 * polygon, with holes) extruded, revolved, swept along straights and bends,
 * lofted between sections, cut, patterned and mirrored, plus imported vendor
 * bodies. The same solid is what the 3D view, the sheets, clash and IFC
 * export read, and what the part's pictures are drawn from. `box`,
 * `cylinder` and `transition` are short forms of those operations.
 *
 * Lengths are measures from the shared unit library (`units.in(24)`) or a
 * parameter's dimension (`p.param(...)`); the kit stores millimetres, as the
 * kernel does. Nothing here names a trade or a vendor.
 */

type Dim = ReferencePlane["offset"];
type ParamDef = PartTypeDefinition["typeParams"][number];
type ParamValue = PartTypeDefinition["typeValues"][string];
type DetailLevel = "coarse" | "medium" | "fine";
type Mechanism = Pick<PartModel3, "bodies" | "joints" | "closures">;
type Point = Sketch["points"][number];
type Entity = Sketch["entities"][number];
type Constraint = Sketch["constraints"][number];

/** A length: a measure (fixed) or a parameter's dimension (`p.param(...)`), which follows the parameter per size. */
export type Length = Measure | Dim;

/**
 * A 2D plan symbol primitive accepted by `PartBuilder.planSymbol` and
 * `parts.setPlanSymbol`. Extends the kernel `SymbolPrimitive` with two
 * ergonomic shorthands normalized before storage:
 * - `kind: "polyline"` may omit `closed` (defaults to `false`).
 * - `kind: "rect"` may pass `{ min: [x1, y1], max: [x2, y2] }` instead of `center` + `size`.
 */
export type PlanSymbolPrimitive =
  | Exclude<SymbolPrimitive, { kind: "rect" | "polyline" }>
  | Extract<SymbolPrimitive, { kind: "rect" }>
  | (Omit<Extract<SymbolPrimitive, { kind: "rect" }>, "center" | "size"> & {
      readonly min: readonly [number, number];
      readonly max: readonly [number, number];
      readonly center?: undefined;
      readonly size?: undefined;
    })
  | (Omit<Extract<SymbolPrimitive, { kind: "polyline" }>, "closed"> & {
      readonly closed?: boolean;
    });

export const FACES = ["top", "bottom", "front", "back", "left", "right"] as const;
export type Face = (typeof FACES)[number];

/** The drawing planes a profile is drawn on: plan (x right, y up, pushed up z), front (y right, z up, pushed along x toward the front), side (x right, z up, pushed along y to the left). */
export const VIEWS = ["plan", "front", "side"] as const;
export type View = (typeof VIEWS)[number];

const VIEW_AXIS: Readonly<Record<View, PlaneAxis>> = { plan: "z", front: "x", side: "y" };
const BUILTIN_PLANE: Readonly<Record<PlaneAxis, string>> = { x: "center_lr", y: "center_fb", z: "base" };

export class PartBuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PartBuildError";
  }
}

function describeInvalidValue(v: unknown): string {
  if (v === undefined) return "undefined";
  if (v === null) return "null";
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return JSON.stringify(v.length > 40 ? `${v.slice(0, 37)}...` : v);
  if (typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return `array(${v.length})`;
  if (typeof v === "object") {
    const keys = Object.keys(v as Record<string, unknown>);
    return keys.length > 0 ? `{ ${keys.slice(0, 4).join(", ")} }` : "{}";
  }
  return typeof v;
}

function isMeasure(v: unknown): v is Measure {
  return typeof v === "object" && v !== null && "kind" in v && "value" in v;
}

function isParamDim(v: unknown): v is { readonly param: string; readonly scale?: number; readonly add?: number } {
  return typeof v === "object" && v !== null && "param" in v && typeof (v as { param?: unknown }).param === "string";
}

function isFormulaDim(v: unknown): v is { readonly formula: string } {
  return typeof v === "object" && v !== null && "formula" in v && typeof (v as { formula?: unknown }).formula === "string";
}

function mm(v: Length, what: string): Dim {
  if (v === undefined || v === null) {
    throw new PartBuildError(`${what} is required (got ${v === null ? "null" : "undefined"}); pass a length like units.in(12) or a parameter dimension.`);
  }
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new PartBuildError(`${what} must be a finite number (got ${String(v)}).`);
    return v;
  }
  if (isMeasure(v)) {
    if (v.kind !== "length") throw new PartBuildError(`${what} is a length; the value given is a ${v.kind}.`);
    return Math.round(measureIn(v, "mm") * 1000) / 1000;
  }
  if (isParamDim(v) || isFormulaDim(v)) return v;
  throw new PartBuildError(`${what} must be a length (e.g. units.in(12)), a number in mm, or a parameter dimension (got ${describeInvalidValue(v)}).`);
}

/** A point in a part's own frame, for `parts.pieceAlong`. */
export interface PiecePoint {
  readonly x: Length;
  readonly y: Length;
  readonly z: Length;
}

/** A solid of a part type's simple geometry (`PartTypeDefinition.geometry`), as `parts.pieceAlong` makes one. */
export type PiecePrimitive = PartTypeDefinition["geometry"][number];

/**
 * One solid of a part type pushed from `from` to `to` (points in the part's own frame): a level or sloped rail, a
 * raked baluster, a post. `section` is its outline across the push, from the line: its x level and square across the
 * push (to the left, looking along it), its y the rest of the frame (up, for a level or sloped push). Pushed
 * straight up, it is an upright `extrusion` and `section` is its plan outline from `from`; any other way, an
 * `oriented_extrusion`. Every reader (3D, sections, clash, exports) draws it where it is, and an IFC railing of
 * several solids comes in as these.
 */
function pieceAlong(from: PiecePoint, to: PiecePoint, section: readonly (readonly [Length, Length])[], opts: { readonly material?: string } = {}): PiecePrimitive {
  const a = [fixed(from.x, "from.x"), fixed(from.y, "from.y"), fixed(from.z, "from.z")] as const;
  const b = [fixed(to.x, "to.x"), fixed(to.y, "to.y"), fixed(to.z, "to.z")] as const;
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
  const length = Math.hypot(...d);
  if (!(length > 0)) throw new PartBuildError("pieceAlong: `from` and `to` are the same point; a piece needs a length.");
  if (section.length < 3 || section.length > 64) throw new PartBuildError(`pieceAlong: a section needs 3 to 64 corners (got ${section.length}).`);
  const corners = section.map(([u, v], i) => [fixed(u, `section[${i}][0]`), fixed(v, `section[${i}][1]`)] as const);
  const material = opts.material ? { material: opts.material } : {};
  const round = (n: number) => Math.round(n * 1000) / 1000 + 0;
  const height = round(length);
  if (!Number.isFinite(height) || height <= 0) throw new PartBuildError("pieceAlong: the piece needs a finite positive length after rounding to 0.001 mm.");
  // A direction to nine places: what the importer keeps, so a piece drawn here and one brought in read alike.
  const axis: [number, number, number] = [d[0], d[1], d[2]].map((n) => Math.round((n / length) * 1e9) / 1e9 + 0) as [number, number, number];
  const frame = orientedExtrusionFrame(axis);
  // Each corner from the part's point, read along the frame the stored direction gives.
  const along = (p: readonly [number, number, number], f: readonly [number, number, number]) => p[0] * f[0] + p[1] * f[1] + p[2] * f[2];
  const sectionPoints = corners.map(([u, v]) => {
    if (!frame) return { x: round(a[0] + u), y: round(a[1] + v) };
    const p = [0, 1, 2].map((i) => a[i]! + frame.y[i]! * u + frame.z[i]! * v) as unknown as [number, number, number];
    return { x: round(along(p, frame.y)), y: round(along(p, frame.z)) };
  });
  // Check the actual stored coordinates. A tiny edge can disappear when rounded to 0.001 mm.
  const ring = simplePrismRing(sectionPoints);
  if (!Array.isArray(ring)) throw new PartBuildError("pieceAlong: draw a section with positive area whose edges do not cross or touch.");
  const profile = ring.map(({ x, y }): [number, number] => [x, y]);
  if (!frame) return { kind: "extrusion", profile, z: round(a[2]), height, ...material };
  return { kind: "oriented_extrusion", profile, z: round(along(a, frame.x)), height, axis, ...material };
}

/** A fixed length in millimetres; a parameter's dimension is refused in words (paths and polygon corners are fixed per size). */
function fixed(v: Length, what: string): number {
  const d = mm(v, what);
  if (typeof d !== "number") throw new PartBuildError(`${what} must be a fixed length (units.in(…)), not a parameter: it is worked out once per size.`);
  return d;
}

function scaled(d: Dim, by: number): Dim {
  if (typeof d === "number") return Math.round(d * by * 1000) / 1000;
  if (isParamDim(d)) return { param: d.param, scale: (d.scale ?? 1) * by, ...(d.add !== undefined ? { add: d.add * by } : {}) };
  if (isFormulaDim(d)) return { formula: `(${d.formula}) * ${by}` };
  throw new PartBuildError(`Expected a numeric, parameter, or formula dimension (got ${describeInvalidValue(d)}).`);
}

function term(d: Dim): string {
  if (typeof d === "number") return String(d);
  if (isParamDim(d)) return `(${d.param} * ${d.scale ?? 1} + ${d.add ?? 0})`;
  if (isFormulaDim(d)) return `(${d.formula})`;
  throw new PartBuildError(`Expected a numeric, parameter, or formula dimension (got ${describeInvalidValue(d)}).`);
}

function sum(a: Dim, b: Dim): Dim {
  if (typeof a === "number" && typeof b === "number") return Math.round((a + b) * 1000) / 1000;
  if (typeof b === "number" && isParamDim(a)) return { ...a, add: (a.add ?? 0) + b };
  if (typeof a === "number" && isParamDim(b)) return { ...b, add: (b.add ?? 0) + a };
  return { formula: `${term(a)} + ${term(b)}` };
}

function normalizePlanSymbolPrimitive(p: PlanSymbolPrimitive): SymbolPrimitive {
  if (p.kind === "polyline") {
    return { ...p, closed: p.closed ?? false };
  }
  if (
    p.kind === "rect" &&
    "min" in p &&
    p.min !== undefined &&
    "max" in p &&
    p.max !== undefined &&
    !("center" in p && p.center !== undefined) &&
    !("size" in p && p.size !== undefined)
  ) {
    const { min, max, ...rest } = p;
    const [x1, y1] = min;
    const [x2, y2] = max;
    if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
      throw new PartBuildError("planSymbol rect min/max coordinates must be finite numbers.");
    }
    const center: [number, number] = [(x1 + x2) / 2, (y1 + y2) / 2];
    const size: [number, number] = [Math.abs(x2 - x1), Math.abs(y2 - y1)];
    return { ...rest, kind: "rect", center, size };
  }
  return p as SymbolPrimitive;
}

const neg = (d: Dim): Dim => scaled(d, -1);
const isZero = (d: Dim): boolean => typeof d === "number" && Math.abs(d) < 1e-9;

// ------------------------------------------------------------------ profiles

type Corner = { readonly kind: "fillet" | "chamfer"; readonly size: Dim };
type Shape =
  | { readonly kind: "rect"; readonly w: Dim; readonly h: Dim; readonly cx: Dim; readonly cy: Dim; readonly corner?: Corner }
  | { readonly kind: "circle"; readonly r: Dim; readonly cx: Dim; readonly cy: Dim }
  | { readonly kind: "polygon"; readonly pts: readonly (readonly [number, number])[]; readonly corner?: { readonly kind: "fillet" | "chamfer"; readonly size: number } };

/**
 * A closed 2D outline with any holes, drawn in a view's own coordinates and
 * used by any body operation. Build one with `parts.rect`, `parts.circle` or
 * `parts.polygon`; `hole` cuts another outline through it; `at` moves it.
 */
export class Profile {
  constructor(
    readonly outline: Shape,
    readonly holes: readonly Shape[] = [],
  ) {}

  /** This profile with `inner`'s outline cut through it. */
  hole(inner: Profile): Profile {
    if (inner.holes.length > 0) throw new PartBuildError("A hole can't have holes of its own; cut them as separate holes.");
    return new Profile(this.outline, [...this.holes, inner.outline]);
  }

  /** The same profile moved by (du, dv) in its view's coordinates. */
  at(du: Length, dv: Length): Profile {
    const u = mm(du, "Move");
    const v = mm(dv, "Move");
    const move = (s: Shape): Shape => {
      if (s.kind === "polygon") {
        const fu = fixed(du, "Moving a polygon");
        const fv = fixed(dv, "Moving a polygon");
        return { ...s, pts: s.pts.map(([a, b]) => [a + fu, b + fv] as const) };
      }
      return { ...s, cx: sum(s.cx, u), cy: sum(s.cy, v) };
    };
    return new Profile(move(this.outline), this.holes.map(move));
  }
}

/** Only the body options of a wider spec (a box's `at` also carries its position). */
function bodyOpts(o: BodyOptions | undefined): BodyOptions {
  return { ...(o?.cut ? { cut: true } : {}), ...(o?.show ? { show: o.show } : {}), ...(o?.material ? { material: o.material } : {}), ...(o?.id ? { id: o.id } : {}) };
}

function centerOf(c: readonly [Length, Length] | undefined): [Dim, Dim] {
  return c ? [mm(c[0], "Centre"), mm(c[1], "Centre")] : [0, 0];
}

function rectProfile(width: Length, height: Length, opts: { readonly center?: readonly [Length, Length]; readonly fillet?: Length; readonly chamfer?: Length } = {}): Profile {
  if (opts.fillet !== undefined && opts.chamfer !== undefined) throw new PartBuildError("A rectangle's corners are filleted or chamfered, not both.");
  const [cx, cy] = centerOf(opts.center);
  const corner: Corner | undefined = opts.fillet !== undefined ? { kind: "fillet", size: mm(opts.fillet, "Fillet") } : opts.chamfer !== undefined ? { kind: "chamfer", size: mm(opts.chamfer, "Chamfer") } : undefined;
  return new Profile({ kind: "rect", w: mm(width, "Width"), h: mm(height, "Height"), cx, cy, ...(corner && !isZero(corner.size) ? { corner } : {}) });
}

function circleProfile(diameter: Length, opts: { readonly center?: readonly [Length, Length] } = {}): Profile {
  const [cx, cy] = centerOf(opts.center);
  return new Profile({ kind: "circle", r: scaled(mm(diameter, "Diameter"), 0.5), cx, cy });
}

function polygonProfile(points: readonly (readonly [Length, Length])[], opts: { readonly fillet?: Length; readonly chamfer?: Length } = {}): Profile {
  if (points.length < 3) throw new PartBuildError("A polygon needs three or more corners.");
  if (points.length > PART_LIMITS.polygonCorners) throw new PartBuildError(`A polygon has at most ${PART_LIMITS.polygonCorners} corners; this one has ${points.length}.`);
  if (opts.fillet !== undefined && opts.chamfer !== undefined) throw new PartBuildError("A polygon's corners are filleted or chamfered, not both.");
  let pts = points.map(([u, v], i) => [fixed(u, `Corner ${i + 1}`), fixed(v, `Corner ${i + 1}`)] as const);
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i] as readonly [number, number];
    const b = pts[(i + 1) % pts.length] as readonly [number, number];
    area += a[0] * b[1] - b[0] * a[1];
  }
  if (Math.abs(area) < 1e-6) throw new PartBuildError("The polygon encloses no area.");
  if (area < 0) pts = [...pts].reverse();
  const corner = opts.fillet !== undefined ? { kind: "fillet" as const, size: fixed(opts.fillet, "Fillet") } : opts.chamfer !== undefined ? { kind: "chamfer" as const, size: fixed(opts.chamfer, "Chamfer") } : undefined;
  return new Profile({ kind: "polygon", pts, ...(corner && corner.size > 0 ? { corner } : {}) });
}

// ------------------------------------------------------------------ the builder

export interface PartStart {
  /** The size's name (the type name people see: "24x12"). */
  readonly type: string;
  /** Ordered subcomponents, their internal paths, diagram and performance data. */
  readonly assembly?: Pick<PartTypeDefinition, "sections" | "sectionLinks" | "schematic" | "curves" | "scheduleKey">;
  /** A visual rendering alongside the measured solid. */
  readonly visualAsset?: PartTypeDefinition["visualAsset"];
  /** Plan representation and editable size rows on a modeled part. */
  readonly planDisplay?: PartModel2["planDisplay"];
  readonly sizes?: PartModel2["types"];
  /** Shared mark used by drawing tags and schedules. */
  readonly typeMark?: string;
  /** One of the kernel's part categories. */
  readonly category: (typeof PART_CATEGORIES)[number];
  readonly description?: string;
  /** Optional placement hosting rule: `"wall_face"` snaps flush onto wall finish faces (+Y into room) and auto-rotates on hover/drag. */
  readonly hosting?: PartHostingMode;
  /** What a tag shows, in order: parameter names, or "mark" / "type_name". */
  readonly tagFields?: readonly string[];
}

export interface ConnectorOnFace {
  readonly id: string;
  readonly label: string;
  /** A connector domain the registry knows (duct, pipe, electrical, …). */
  readonly domain: Exclude<ServiceConnector, "none">;
  /** A system kind the registry knows. */
  readonly systemKind: PartConnector["systemKind"];
  /** `rect` takes width and height, `round` a diameter, `none` neither (a power point). */
  readonly shape: "rect" | "round" | "none";
  readonly width?: Length;
  readonly height?: Length;
  readonly diameter?: Length;
  /** Offset on the face from its centre: along the face's first and second axes (top/bottom: x, y; front/back: y, z from mid-height; left/right: x, z from mid-height). */
  readonly offset?: readonly [Length, Length];
  readonly flow?: number | Dim;
  readonly flowDirection?: "in" | "out" | "bidirectional";
  /** Explicit network role on this port (`"source"`, `"load"`, or `"passthrough"`). */
  readonly role?: ConnectorRole;
  /** True when this connector is intentionally open to atmosphere / space by design. */
  readonly openAsDesigned?: boolean;
  /** How the opening joins the next piece: an end type an add-on declares (`<pack>.<name>`). */
  readonly endType?: string;
  /** Local width direction for a rectangular port. Must be perpendicular to its facing. */
  readonly widthAxis?: readonly [number, number, number];
  /** Outdoor air intake protection and connector-specific registered values. */
  readonly intake?: PartConnector["intake"];
  readonly values?: PartConnector["values"];
  /** Supply volts, a parameter, or a list of nameplate ratings such as [208, 230]. */
  readonly voltage?: Dim | readonly number[];
  readonly poles?: 1 | 2 | 3;
  readonly loadClass?: string;
  readonly continuous?: boolean;
  readonly motorHp?: Dim;
}

/** Connector placement spec at an exact local point on the part. */
export type ConnectorAtSpec = Omit<ConnectorOnFace, "offset"> & {
  readonly at: readonly [Length, Length, Length];
  /** A named face or any nonzero outward vector in local XYZ coordinates. */
  readonly facing: Face | readonly [number, number, number];
};

/** Common options of every body operation. */
export interface BodyOptions {
  /** Removes material instead of adding it. */
  readonly cut?: boolean;
  /** Detail levels it shows at (absent: all). */
  readonly show?: readonly DetailLevel[];
  readonly material?: string;
  /** Its id, to pattern or mirror it later (absent: f1, f2, …). */
  readonly id?: string;
}

export type PathSegment = { readonly straight: Length } | { readonly bend: { readonly radius: Length; readonly angle: number; readonly turn: "left" | "right" } };

export interface SweepPath {
  /** The view the path is drawn in, and how far along its axis (plan: height; front: x; side: y). */
  readonly on: View;
  readonly at?: Length;
  /** Where it starts, in the view's coordinates. */
  readonly start: readonly [Length, Length];
  /** Which way it starts, as drawn in the view. */
  readonly heading: "right" | "left" | "up" | "down";
  readonly segments: readonly PathSegment[];
}

const NORMALS: Readonly<Record<Face, readonly [number, number, number]>> = {
  top: [0, 0, 1],
  bottom: [0, 0, -1],
  front: [1, 0, 0],
  back: [-1, 0, 0],
  left: [0, 1, 0],
  right: [0, -1, 0],
};

/** The connector frame's width direction: across the face, square to the normal. */
const WIDTH_AXIS: Readonly<Record<Face, readonly [number, number, number]>> = {
  top: [0, 1, 0],
  bottom: [0, 1, 0],
  front: [0, 1, 0],
  back: [0, 1, 0],
  left: [1, 0, 0],
  right: [1, 0, 0],
};

type ConnectorAxis = readonly [number, number, number];

function unitAxis(vector: ConnectorAxis, field: string): ConnectorAxis {
  if (!Array.isArray(vector) || vector.length !== 3 || !vector.every(Number.isFinite)) {
    throw new PartBuildError(`${field} needs three finite XYZ components.`);
  }
  const [x, y, z] = vector;
  const length = Math.hypot(x, y, z);
  if (!(length > 0 && Number.isFinite(length))) throw new PartBuildError(`${field} needs a nonzero direction.`);
  return [x / length, y / length, z / length];
}

/** Match the usual face conventions and keep oblique openings level unless
 * a width direction explicitly sets the roll. */
function portFrame(facing: ConnectorAtSpec["facing"], c: Omit<ConnectorOnFace, "offset">) {
  if (typeof facing === "string" && !FACES.includes(facing)) {
    throw new PartBuildError(`Connector ${c.id} needs a face (${FACES.join(", ")}) or an outward XYZ vector.`);
  }
  const direction = typeof facing === "string" ? NORMALS[facing] : unitAxis(facing, `Connector ${c.id} facing`);
  const [x, y, z] = direction;
  if (c.widthAxis !== undefined) {
    if (c.shape !== "rect") throw new PartBuildError(`Connector ${c.id} needs a rectangular opening to set widthAxis.`);
    const width = unitAxis(c.widthAxis, `Connector ${c.id} widthAxis`);
    if (Math.abs(x * width[0] + y * width[1] + z * width[2]) > 1e-6) {
      throw new PartBuildError(`Connector ${c.id} widthAxis must be perpendicular to its facing.`);
    }
    return { direction, width };
  }
  const width = typeof facing === "string" ? WIDTH_AXIS[facing]
    : x === 0 && y === 0 ? WIDTH_AXIS.top
    : unitAxis([-y, x, 0], `Connector ${c.id} widthAxis`);
  return { direction, width };
}

interface SketchDraft {
  readonly id: string;
  readonly name: string;
  readonly plane: string;
  readonly points: Point[];
  readonly entities: Entity[];
  readonly constraints: Constraint[];
}

const slug = (s: string) => {
  const out = s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  return /^[a-z]/.test(out) ? out : `p_${out}`.slice(0, 40);
};

const PART_BODY_OPTIONS = knownOptionKeys<BodyOptions>({
  cut: true,
  show: true,
  material: true,
  id: true,
});

type ParameterOptions = {
  readonly label: string;
  readonly unit?: ParamDef["unit"];
  readonly min?: number;
  readonly max?: number;
  readonly choices?: readonly string[];
  readonly required?: boolean;
  readonly maxLength?: number;
};

type TypeParameter = ParameterOptions & (
  | { readonly kind?: ParamDef["kind"]; readonly value: Measure | ParamValue; readonly formula?: never }
  | { readonly kind: "number" | "length" | "angle"; readonly formula: string; readonly value?: never }
);

type InstanceParameter = ParameterOptions & {
  readonly kind: ParamDef["kind"];
  readonly default?: Measure | ParamValue;
  readonly showDefaultAsBlank?: boolean;
  readonly formula?: string;
};

const PARAMETER_OPTIONS = {
  label: true, unit: true, min: true, max: true, choices: true, required: true, maxLength: true, kind: true, formula: true,
} as const;
const PART_PARAM_OPTIONS = knownOptionKeys<TypeParameter>({ ...PARAMETER_OPTIONS, value: true });
const PART_INSTANCE_PARAM_OPTIONS = knownOptionKeys<InstanceParameter>({ ...PARAMETER_OPTIONS, default: true, showDefaultAsBlank: true });
const TERMINAL_PARAM_OPTIONS = knownOptionKeys<{ readonly airflow?: number }>({ airflow: true });

/**
 * A part's air pressure drop (`PartBuilder.airPressureDrop`): the
 * manufacturer's published value or the engineer's own entry. Give `inWc`
 * (inches of water) with the airflow it is rated at (`atCfm`; leave it out
 * when the drop is already at the part's design airflow), or a
 * `lossCoefficient` C on the velocity pressure at the part's duct connector.
 */
export interface AirPressureDrop {
  /** Pressure drop in inches of water (in. w.g.), 0 or more. */
  readonly inWc?: number;
  /** The airflow `inWc` is rated at, CFM. The duct pressure report scales the drop by the square of the flow ratio. */
  readonly atCfm?: number;
  /** Loss coefficient C, used when no `inWc` is given: loss = C x velocity pressure at the part's fan-side duct connector. */
  readonly lossCoefficient?: number;
}
const AIR_PRESSURE_DROP_OPTIONS = knownOptionKeys<AirPressureDrop>({ inWc: true, atCfm: true, lossCoefficient: true });
/** The type parameters the duct pressure report reads a part's drop from (bim-pack-mechanical routing/part-pressure.ts). */
const AIR_PRESSURE_DROP_PARAMS = { drop: "pressure_drop", ratedAirflow: "pressure_drop_airflow", lossCoefficient: "loss_coefficient" } as const;
/** No real product sits above these; a value beyond them is a typing slip (10 in. w.g. is 2.5 kPa). */
const AIR_PRESSURE_DROP_MAX_IN_WC = 10;
const AIR_LOSS_COEFFICIENT_MAX = 1000;

/**
 * A unit's manufacturer ratings for the energy model (`PartBuilder.hvacRatings`).
 * `heating` is required: the export never guesses a packaged terminal unit's or
 * an air handler's heat. Capacities are AHRI net ratings.
 */
export interface HvacRatings {
  readonly heating: HvacHeatingType;
  /** Rated (AHRI, net) cooling capacity, Btu/h. */
  readonly coolingBtuh?: number;
  /** Rated heating output, Btu/h (a heat pump at 47 °F, a furnace's output, an electric coil's output). */
  readonly heatingBtuh?: number;
  /** A heat pump's supplemental electric heat, kW. 0 says it has none. */
  readonly supplementalHeatKw?: number;
  /** Rated supply airflow, cfm. */
  readonly airflowCfm?: number;
  /** Outdoor airflow, cfm, when the unit brings in outdoor air. */
  readonly outdoorAirCfm?: number;
  readonly seer2?: number;
  readonly eer2?: number;
  readonly hspf2?: number;
  /** EER (AHRI 310/380, packaged terminal units). */
  readonly eer?: number;
  /** Heating COP at 47 °F (AHRI 310/380). */
  readonly cop47?: number;
  /** AFUE or thermal efficiency, percent. */
  readonly afue?: number;
  /** Whether the unit has an air-side economizer. The energy export gives free cooling only to a unit that says so. A unit built with `parts.unitAirPath` says it there. */
  readonly economizer?: boolean;
  /** The economizer returns to minimum outdoor air above this outdoor dry bulb, °F. A limit on the outdoor air damper section wins. */
  readonly economizerHighLimitF?: number;
  /** The economizer returns to minimum outdoor air above this outdoor enthalpy, Btu/lb. */
  readonly economizerHighLimitBtuLb?: number;
}
const HVAC_RATING_KEYS: Readonly<Record<Exclude<keyof HvacRatings, "heating" | "economizer">, string>> = {
  coolingBtuh: HVAC_RATING_PARAMS.coolingCapacityBtuh,
  heatingBtuh: HVAC_RATING_PARAMS.heatingCapacityBtuh,
  supplementalHeatKw: HVAC_RATING_PARAMS.supplementalHeatKw,
  airflowCfm: HVAC_RATING_PARAMS.airflowCfm,
  outdoorAirCfm: HVAC_RATING_PARAMS.outdoorAirCfm,
  seer2: HVAC_RATING_PARAMS.seer2,
  eer2: HVAC_RATING_PARAMS.eer2,
  hspf2: HVAC_RATING_PARAMS.hspf2,
  eer: HVAC_RATING_PARAMS.eer,
  cop47: HVAC_RATING_PARAMS.cop47,
  afue: HVAC_RATING_PARAMS.afue,
  economizerHighLimitF: HVAC_RATING_PARAMS.economizerHighLimitF,
  economizerHighLimitBtuLb: HVAC_RATING_PARAMS.economizerHighLimitBtuLb,
};
const HVAC_RATING_OPTIONS = knownOptionKeys<HvacRatings>({ heating: true, economizer: true, ...Object.fromEntries(Object.keys(HVAC_RATING_KEYS).map((k) => [k, true])) } as Record<keyof HvacRatings, true>);

/**
 * What an energy-code check reads from a unit beyond its ratings
 * (`PartBuilder.energyCodeData`). Give only what the submittal states: a value
 * left out is reported as not stated, never assumed.
 */
export interface EnergyCodeData {
  readonly equipmentClass?: HvacEquipmentClass;
  readonly ieer?: number;
  readonly cop17?: number;
  readonly zoning?: (typeof SYSTEM_ZONINGS)[number];
  readonly economizer?: (typeof ECONOMIZER_TYPES)[number];
  readonly economizerHighLimit?: HighLimitType;
  /** High-limit settings, °F and Btu/lb. */
  readonly economizerHighLimitF?: number;
  readonly economizerHighLimitBtuLb?: number;
  readonly economizerRelief?: (typeof ECONOMIZER_RELIEFS)[number];
  readonly economizerFaultDetection?: boolean;
  readonly modulatingOutdoorDamper?: boolean;
  readonly demandControlVentilation?: boolean;
  /** Enthalpy recovery ratio at design, percent. 0 says the unit has no energy recovery. */
  readonly energyRecoveryRatioPct?: number;
  readonly exhaustAirCfm?: number;
  readonly outdoorDamperMotorized?: boolean;
  /** Damper leakage at 1 in. w.g., cfm per ft² of damper. */
  readonly outdoorDamperLeakage?: number;
  readonly exhaustDamperMotorized?: boolean;
  readonly exhaustDamperLeakage?: number;
  /** The damper's smaller dimension, inches. */
  readonly exhaustDamperMinIn?: number;
  /** Totals for every fan in the system: supply, return, relief, exhaust, terminal. */
  readonly fanMotorHp?: number;
  readonly fanBhp?: number;
  /** The code's pressure adjustment A, brake horsepower, with credits and deductions. */
  readonly fanPressureAdjustmentHp?: number;
  readonly fanVolumeControl?: (typeof FAN_VOLUME_CONTROLS)[number];
  readonly fanLowSpeedPct?: number;
  readonly fanLowPowerPct?: number;
  readonly automaticStart?: boolean;
  readonly setbackControl?: boolean;
  readonly supplementalHeatLockout?: boolean;
  /**
   * Exceptions claimed for the unit, as the code lists them
   * (`mechanical.energyCode(ctx).code.exceptions`), such as
   * `economizer:heat_recovery`. The check reports one the code doesn't have.
   */
  readonly exceptions?: readonly string[];
}
const ENERGY_CODE_DATA_OPTIONS = knownOptionKeys<EnergyCodeData>(Object.fromEntries(Object.keys(ENERGY_CODE_PARAMS).map((k) => [k, true])) as Record<keyof EnergyCodeData, true>);

/** `EnergyCodeData` and `HvacRatings` keys as the stored parameter values, each checked. */
export function energyCodeValues(data: EnergyCodeData & Omit<Partial<HvacRatings>, keyof EnergyCodeData>, where: string): Record<string, ParamValue> {
  const names: Readonly<Record<string, string>> = { ...HVAC_RATING_KEYS, heating: HVAC_RATING_PARAMS.heatingType, ...ENERGY_CODE_PARAMS };
  const out: Record<string, ParamValue> = {};
  const given: readonly (readonly [string, unknown])[] = Object.entries(data);
  for (const [key, v] of given) {
    if (v === undefined) continue;
    const name = Object.hasOwn(names, key) ? names[key] : undefined;
    const def = ENERGY_CODE_INPUT_DEFS.find((d) => d.name === name);
    if (!name || !def) throw new PartBuildError(`${where}: ${key} isn't a value it takes. Use ${Object.keys(names).join(", ")}.`);
    if (key === "exceptions") {
      const list: readonly unknown[] | undefined = Array.isArray(v) ? v : undefined;
      const bad = list ? list.find((id) => typeof id !== "string" || !ENERGY_CODE_EXCEPTION_ID.test(id)) : v;
      if (!list || bad !== undefined) throw new PartBuildError(`${where}: exceptions is a list of ids written group:name, as the code lists them (mechanical.energyCode), such as "economizer:heat_recovery" (got ${describeInvalidValue(bad)}).`);
      out[name] = list.join(" ");
      continue;
    }
    const issue = energyCodeValueIssue(def, v);
    if (issue) throw new PartBuildError(`${where}: ${key} (${issue}; got ${describeInvalidValue(v)}).`);
    out[name] = v as ParamValue;
  }
  return out;
}
const COOLING_TABLE_OPTIONS = knownOptionKeys<CoolingCapacityTableSpec>({ basis: true, source: true, stages: true });
const COOLING_STAGE_OPTIONS = knownOptionKeys<CoolingCapacityStageSpec>({ airflowCfm: true, rows: true, indoorFanW: true, subcooling: true, hotGasReheat: true });
const COOLING_MODE_OPTIONS = knownOptionKeys<CoolingModeTableSpec>({ rows: true, indoorFanW: true });
/** The built-in air terminals' instance parameter names and airflow ceiling (bim-pack-mechanical library/mechanical.ts). */
const TERMINAL_AIRFLOW = "airflow";
const TERMINAL_ROOM = "room";
const TERMINAL_MAX_CFM = 20000;

function parameterOptions(name: string, kind: ParamDef["kind"], spec: ParameterOptions): ParamDef {
  if (spec.min !== undefined && spec.max !== undefined && spec.min > spec.max) throw new PartBuildError(`${spec.label} has a minimum greater than its maximum.`);
  if (kind === "choice" && !spec.choices?.length) throw new PartBuildError(`${spec.label} is a choice: give its choices.`);
  return {
    name, label: spec.label, kind,
    ...(kind === "length" ? { unit: "mm" } : spec.unit ? { unit: spec.unit } : {}),
    ...(spec.choices ? { choices: [...spec.choices] } : {}),
    ...(spec.min !== undefined ? { min: spec.min } : {}),
    ...(spec.max !== undefined ? { max: spec.max } : {}),
    ...(spec.required !== undefined ? { required: spec.required } : {}),
    ...(spec.maxLength !== undefined ? { maxLength: spec.maxLength } : {}),
  };
}

function parameterValue(value: Measure | ParamValue, p: ParamDef): ParamValue {
  if (!isMeasure(value)) return value;
  if (p.kind !== "length") throw new PartBuildError(`${p.label} needs a length parameter for a measured value.`);
  return fixed(value, p.label);
}

const PART_EXTRUDE_OPTIONS = knownOptionKeys<{
  readonly on?: View;
  readonly at?: Length;
  readonly from?: Length;
  readonly to: Length;
} & BodyOptions>({
  on: true,
  at: true,
  from: true,
  to: true,
  cut: true,
  show: true,
  material: true,
  id: true,
});

const PART_CUT_OPTIONS = knownOptionKeys<{
  readonly on?: View;
  readonly at?: Length;
  readonly from?: Length;
  readonly to: Length;
} & Omit<BodyOptions, "cut">>({
  on: true,
  at: true,
  from: true,
  to: true,
  show: true,
  material: true,
  id: true,
});

const PART_REVOLVE_OPTIONS = knownOptionKeys<{
  readonly on?: View;
  readonly at?: Length;
  readonly axis: readonly [readonly [Length, Length], readonly [Length, Length]];
  readonly angle?: number;
  readonly startAngle?: number;
} & BodyOptions>({
  on: true,
  at: true,
  axis: true,
  angle: true,
  startAngle: true,
  cut: true,
  show: true,
  material: true,
  id: true,
});

const PART_LOFT_SECTION_OPTIONS = knownOptionKeys<{
  readonly profile: Profile;
  readonly on?: View;
  readonly at: Length;
}>({
  profile: true,
  on: true,
  at: true,
});

const PART_BOX_SIZE_OPTIONS = knownOptionKeys<{
  readonly length: Length;
  readonly width: Length;
  readonly height: Length;
}>({
  length: true,
  width: true,
  height: true,
});

const PART_BOX_AT_OPTIONS = knownOptionKeys<{
  readonly x?: Length;
  readonly y?: Length;
  readonly base?: Length;
} & BodyOptions>({
  x: true,
  y: true,
  base: true,
  cut: true,
  show: true,
  material: true,
  id: true,
});

const PART_CYLINDER_SPEC_OPTIONS = knownOptionKeys<{
  readonly diameter: Length;
  readonly length?: Length;
  readonly height?: Length;
  readonly axis?: "x" | "y" | "z";
}>({
  diameter: true,
  length: true,
  height: true,
  axis: true,
});

const PART_CYLINDER_AT_OPTIONS = knownOptionKeys<{
  readonly x?: Length;
  readonly y?: Length;
  readonly z?: Length;
  readonly base?: Length;
} & BodyOptions>({
  x: true,
  y: true,
  z: true,
  base: true,
  cut: true,
  show: true,
  material: true,
  id: true,
});

const PART_TRANSITION_OPTIONS = knownOptionKeys<{
  readonly length: Length;
  readonly fromWidth: Length;
  readonly toWidth: Length;
  readonly height?: Length;
  readonly fromHeight?: Length;
  readonly toHeight?: Length;
  readonly offset?: readonly [Length, Length];
} & BodyOptions>({
  length: true,
  fromWidth: true,
  toWidth: true,
  height: true,
  fromHeight: true,
  toHeight: true,
  offset: true,
  cut: true,
  show: true,
  material: true,
  id: true,
});

const PART_IMPORT_BODY_AT_OPTIONS = knownOptionKeys<{
  readonly x?: Length;
  readonly y?: Length;
  readonly z?: Length;
  readonly turn?: number;
}>({
  x: true,
  y: true,
  z: true,
  turn: true,
});

const PART_SYMBOL_DRAW_OPTIONS = knownOptionKeys<{
  readonly shapes?: readonly Profile[];
  readonly lines?: readonly (readonly [readonly [Length, Length], readonly [Length, Length]])[];
  readonly texts?: readonly { readonly at: readonly [Length, Length]; readonly text: string; readonly heightMm?: number; readonly anchor?: "start" | "middle" | "end" }[];
  readonly units?: "model" | "paper";
  readonly minPaperMm?: number;
  readonly pen?: "thin" | "medium" | "wide" | "heavy";
  readonly filled?: boolean;
  readonly mask?: boolean;
}>({
  shapes: true,
  lines: true,
  texts: true,
  units: true,
  minPaperMm: true,
  pen: true,
  filled: true,
  mask: true,
});

type ClearanceSpec = Omit<Readonly<ClearanceZone>, "depth" | "width" | "height" | "offset"> & {
  readonly depth: Length;
  readonly width?: Length;
  readonly height?: Length;
  readonly offset?: Length;
};

const PART_CLEARANCE_OPTIONS = knownOptionKeys<ClearanceSpec>({
  id: true, name: true, purpose: true, face: true, depth: true, width: true, height: true, offset: true,
  fromFloor: true, depthFromFace: true, basis: true, excludes: true, toStructure: true, endsAtSuspendedCeiling: true, cite: true,
});

const CONNECTOR_OPTIONS = {
  id: true,
  label: true,
  domain: true,
  systemKind: true,
  shape: true,
  width: true,
  height: true,
  diameter: true,
  flow: true,
  flowDirection: true,
  role: true,
  openAsDesigned: true,
  endType: true,
  widthAxis: true,
  intake: true,
  values: true,
  voltage: true,
  poles: true,
  loadClass: true,
  continuous: true,
  motorHp: true,
} as const;

const PART_CONNECTOR_ON_FACE_OPTIONS = knownOptionKeys<ConnectorOnFace>({ ...CONNECTOR_OPTIONS, offset: true });
const PART_CONNECTOR_AT_OPTIONS = knownOptionKeys<ConnectorAtSpec>({ ...CONNECTOR_OPTIONS, at: true, facing: true });

const ASSEMBLY_OPTIONS = knownOptionKeys<NonNullable<PartStart["assembly"]>>({
  sections: true, sectionLinks: true, schematic: true, curves: true, scheduleKey: true,
});

/** Connector value listing every voltage a dual-rated electrical connector is rated at (read by the electrical add-on). */
const RATED_VOLTAGES_KEY = "electrical.rated_voltages";

/** A connector's `voltage`: one number as given; a list stores its highest as `voltage` and every rating as text ("208/230"). */
function connectorVoltage(voltage: Dim | readonly number[] | undefined, label: string): Pick<PartConnector, "voltage" | "values"> {
  if (voltage === undefined) return {};
  if (typeof voltage === "number" || (typeof voltage === "object" && voltage !== null && ("param" in voltage || "formula" in voltage))) return { voltage };
  if (!Array.isArray(voltage) || voltage.length === 0) throw new Error(`${label}: voltage is a number of volts, or a list of them for a dual-rated device ([208, 230])`);
  for (const v of voltage) {
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new Error(`${label}: voltage ${String(v)} isn't a number of volts above 0`);
  }
  const ratings = [...new Set(voltage)].sort((a, b) => a - b);
  const highest = ratings[ratings.length - 1] as number;
  if (ratings.length === 1) return { voltage: highest };
  return { voltage: highest, values: { [RATED_VOLTAGES_KEY]: ratings.join("/") } };
}

/**
 * The most a part built here can hold. Sketches, profiles, features, planes
 * and outline edges are the kernel's part-model schema limits
 * (`partModelSchema2`, `profileLoopSchema`); polygon corners is the
 * builder's own limit for `parts.polygon`.
 */
export const PART_LIMITS = {
  sketches: 200,
  profiles: 200,
  features: 400,
  planes: 100,
  polygonCorners: 120,
  loopEdges: 400,
} as const;

export type PartLimit = keyof typeof PART_LIMITS;

const PART_LIMIT_WORDS: Readonly<Record<PartLimit, string>> = {
  sketches: "sketches",
  profiles: "profiles",
  features: "features",
  planes: "drawing planes",
  polygonCorners: "most polygon corners",
  loopEdges: "most outline edges",
};

/** What `PartBuilder.headroom` reports: each limit's use, cap and room left. */
export interface PartHeadroom {
  readonly limits: readonly { readonly limit: PartLimit; readonly used: number; readonly cap: number; readonly left: number }[];
  /** The limit with the smallest share left. */
  readonly tightest: PartLimit;
  /** "sketches 3 of 200, …; least room: …", for a report. */
  readonly summary: string;
}

export class PartBuilder {
  private readonly typeParams: ParamDef[] = [];
  private readonly instanceParams: ParamDef[] = [];
  private readonly typeValues: Record<string, ParamValue> = {};
  private readonly connectors: PartConnector[] = [];
  private readonly planes: ReferencePlane[] = [];
  private readonly sketches: SketchDraft[] = [];
  private readonly profiles: PartProfile[] = [];
  private readonly features: PartFeature2[] = [];
  private readonly symbols: PartSymbol[] = [];
  private readonly planSymbols: SymbolPrimitive[] = [];
  private readonly clearances: NonNullable<PartTypeDefinition["clearances"]> = [];
  private motion: Mechanism | undefined;
  private tableCurves: PartTypeDefinition["curves"];
  private readonly positions: PartPosition[] = [];
  private readonly datumFrames: NonNullable<PartTypeDefinition["datumFrames"]> = [];
  private envelope: { readonly length: Dim; readonly width: Dim; readonly height: Dim; readonly x: Dim; readonly y: Dim; readonly base: Dim } | null = null;
  private counter = 0;
  private lastIds: string[] = [];
  private mostCorners = 0;
  /** `terminalParams()` was called: duct connectors without a flow carry `airflow`. */
  private terminal = false;

  constructor(
    private readonly name: string,
    private readonly start: PartStart,
  ) {
    if (start.assembly) assertKnownOptions(start.assembly, ASSEMBLY_OPTIONS, "Part assembly");
  }

  /** Group drawn features into rigid bodies and define how the bodies move. */
  mechanism(spec: Mechanism): this {
    this.motion = spec;
    return this;
  }

  /** A named parked pose or a travel driven by one instance parameter. */
  position(spec: Omit<PartPosition, "envelopes"> & { envelopes?: PartPosition["envelopes"] }): this {
    this.positions.push({ ...spec, envelopes: spec.envelopes ?? [] });
    return this;
  }

  /** An upright named datum in this part's frame, not a reference to a mesh face. */
  datumFrame(spec: { name: string; at: readonly [Length, Length, Length]; yawDeg: number }): this {
    const [x,y,z] = spec.at;
    this.datumFrames.push({ name:spec.name, originMm:[mm(x,"Frame x"),mm(y,"Frame y"),mm(z,"Frame z")], yawDeg:spec.yawDeg });
    return this;
  }

  /**
   * A type parameter, returning its dimension: pass it to a body or a
   * connector and that dimension follows the parameter on every size. A
   * measure becomes a length parameter in millimetres; a number keeps its unit.
   */
  param(name: string, spec: TypeParameter): Dim {
    assertKnownOptions(spec, PART_PARAM_OPTIONS, "PartBuilder.param");
    if (this.typeParams.some((p) => p.name === name) || this.instanceParams.some((p) => p.name === name)) throw new PartBuildError(`Parameter ${name} is declared twice.`);
    // Untyped scripts can still pass invalid combinations outside the TypeParameter union.
    const { value: v, label } = spec;
    if (spec.formula !== undefined) {
      if (v !== undefined) throw new PartBuildError(`${label} is calculated. Omit its value.`);
      if (!spec.kind) throw new PartBuildError(`${label} needs a kind for its formula.`);
      this.typeParams.push({ ...parameterOptions(name, spec.kind, spec), formula: spec.formula });
    } else {
      if (v === undefined || v === null) throw new PartBuildError(`${label} value is required (got ${describeInvalidValue(v)}).`);
      const kind = spec.kind ?? (typeof v === "object" ? "length" : typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : "text");
      const param = parameterOptions(name, kind, spec);
      this.typeValues[name] = parameterValue(v, param);
      this.typeParams.push(param);
    }
    return { param: name };
  }

  /** A value for each placement. Lengths are in millimetres, angles in degrees. */
  instanceParam(name: string, spec: InstanceParameter): this {
    assertKnownOptions(spec, PART_INSTANCE_PARAM_OPTIONS, "PartBuilder.instanceParam");
    if (this.typeParams.some((p) => p.name === name) || this.instanceParams.some((p) => p.name === name)) throw new PartBuildError(`Parameter ${name} is declared twice.`);
    const param = parameterOptions(name, spec.kind, spec);
    if (spec.formula !== undefined && spec.default !== undefined) throw new PartBuildError(`${spec.label} is calculated. Omit its default.`);
    this.instanceParams.push({
      ...param,
      ...(spec.formula !== undefined ? { formula: spec.formula } : {}),
      ...(spec.default !== undefined ? { default: parameterValue(spec.default, param) } : {}),
      ...(spec.showDefaultAsBlank !== undefined ? { showDefaultAsBlank: spec.showDefaultAsBlank } : {}),
    });
    return this;
  }

  /**
   * The air terminal parameters the built-in diffusers, registers, grilles and
   * wall caps have: `airflow` (CFM, a value per placement) and `room` (text).
   * Every duct connector that has no `flow` of its own carries `airflow`, so
   * a run connected to it carries the terminal's CFM; tags show `mark` and
   * `airflow` unless the part names its own `tagFields`. After it,
   * `equipment.place(ctx, { type, values: { airflow: 120, room: "Bath" } })`
   * works on the saved part as it does on `builtin:supply-diffuser-12@1`.
   */
  terminalParams(opts: { readonly airflow?: number } = {}): this {
    assertKnownOptions(opts, TERMINAL_PARAM_OPTIONS, "PartBuilder.terminalParams");
    const cfm = opts.airflow ?? 0;
    if (!Number.isFinite(cfm) || cfm < 0 || cfm > TERMINAL_MAX_CFM) throw new PartBuildError(`terminalParams: airflow is a default in CFM from 0 to ${TERMINAL_MAX_CFM} (got ${describeInvalidValue(cfm)}).`);
    this.instanceParam(TERMINAL_AIRFLOW, { kind: "number", label: "Airflow", unit: "cfm", min: 0, max: TERMINAL_MAX_CFM, default: cfm });
    this.instanceParam(TERMINAL_ROOM, { kind: "text", label: "Room" });
    this.terminal = true;
    return this;
  }

  /**
   * What this part takes out of the air passing through it, on its type: a
   * damper, sound attenuator, filter, coil or modeled fitting the air passes
   * through, or the diffuser, grille, register or louver a duct path ends on.
   * Declares `pressure_drop` (in. w.g.) with `pressure_drop_airflow` (CFM),
   * or `loss_coefficient`. The duct pressure report
   * (`mechanical.airBalance(ctx, { system })`) adds it to every path through
   * the part and to the fan's external static pressure; a part without one
   * adds nothing and is named in the report's warning. The value is the
   * manufacturer's or the engineer's: nothing is built in. One placement can
   * carry its own value instead (`mechanical.setPressureDrop`).
   */
  airPressureDrop(spec: AirPressureDrop): this {
    assertKnownOptions(spec, AIR_PRESSURE_DROP_OPTIONS, "PartBuilder.airPressureDrop");
    const { inWc, atCfm, lossCoefficient } = spec;
    const bad = (v: unknown, max: number, zero: boolean) => typeof v !== "number" || !Number.isFinite(v) || v < 0 || (!zero && v === 0) || v > max;
    if (inWc === undefined && lossCoefficient === undefined) throw new PartBuildError("airPressureDrop: give inWc (pressure drop in inches of water, with atCfm for the airflow it is rated at) or lossCoefficient.");
    if (inWc !== undefined && lossCoefficient !== undefined) throw new PartBuildError("airPressureDrop: give inWc or lossCoefficient, not both. The report would use the pressure drop and ignore the coefficient.");
    if (inWc !== undefined && bad(inWc, AIR_PRESSURE_DROP_MAX_IN_WC, true)) throw new PartBuildError(`airPressureDrop: inWc is the pressure drop in inches of water, from 0 to ${AIR_PRESSURE_DROP_MAX_IN_WC} (got ${describeInvalidValue(inWc)}).`);
    if (atCfm !== undefined && inWc === undefined) throw new PartBuildError("airPressureDrop: atCfm is the airflow a pressure drop is rated at; give inWc with it. A loss coefficient needs no airflow.");
    if (atCfm !== undefined && bad(atCfm, 1_000_000, false)) throw new PartBuildError(`airPressureDrop: atCfm is the airflow the drop is rated at, in CFM, above 0 (got ${describeInvalidValue(atCfm)}).`);
    if (lossCoefficient !== undefined && bad(lossCoefficient, AIR_LOSS_COEFFICIENT_MAX, true)) throw new PartBuildError(`airPressureDrop: lossCoefficient is a number from 0 to ${AIR_LOSS_COEFFICIENT_MAX} (got ${describeInvalidValue(lossCoefficient)}).`);
    if (inWc !== undefined) {
      this.param(AIR_PRESSURE_DROP_PARAMS.drop, { kind: "number", label: "Air pressure drop", unit: "in_wc", min: 0, max: AIR_PRESSURE_DROP_MAX_IN_WC, value: inWc });
      if (atCfm !== undefined) this.param(AIR_PRESSURE_DROP_PARAMS.ratedAirflow, { kind: "number", label: "Pressure drop rated at", unit: "cfm", min: 0, value: atCfm });
    } else if (lossCoefficient !== undefined) {
      this.param(AIR_PRESSURE_DROP_PARAMS.lossCoefficient, { kind: "number", label: "Loss coefficient (C)", min: 0, max: AIR_LOSS_COEFFICIENT_MAX, value: lossCoefficient });
    }
    return this;
  }

  /**
   * The unit's manufacturer ratings as typed type parameters the energy export
   * reads (`thermal.compileEpJson`): `heating_type` (heat_pump,
   * electric_resistance, gas, hot_water, none) and, where given, rated
   * capacities, airflow, SEER2 / EER2 / HSPF2 / EER / COP47 / AFUE,
   * `economizer` and its high limit (dry bulb, enthalpy or both). A rated
   * value becomes a hard-sized EnergyPlus input; one left out is autosized.
   */
  hvacRatings(ratings: HvacRatings): this {
    assertKnownOptions(ratings, HVAC_RATING_OPTIONS, "PartBuilder.hvacRatings");
    if (!(HVAC_HEATING_TYPES as readonly string[]).includes(ratings.heating)) {
      throw new PartBuildError(`hvacRatings: heating is one of ${HVAC_HEATING_TYPES.join(", ")} (got ${describeInvalidValue(ratings.heating)}).`);
    }
    const def = (name: string) => HVAC_RATING_PARAM_DEFS.find((d) => d.name === name)!;
    const heating = def(HVAC_RATING_PARAMS.heatingType);
    this.param(heating.name, { kind: "choice", label: heating.label, choices: heating.choices, value: ratings.heating });
    if (ratings.economizer !== undefined) {
      if (typeof ratings.economizer !== "boolean") throw new PartBuildError("hvacRatings: economizer must be true or false.");
      this.#sharedParam(HVAC_RATING_PARAMS.economizer, { kind: "boolean", label: def(HVAC_RATING_PARAMS.economizer).label, value: ratings.economizer });
    }
    for (const [key, name] of Object.entries(HVAC_RATING_KEYS) as [Exclude<keyof HvacRatings, "heating" | "economizer">, string][]) {
      const v = ratings[key];
      if (v === undefined) continue;
      const d = def(name);
      if (typeof v !== "number" || !Number.isFinite(v) || (key === "supplementalHeatKw" ? v < 0 : v <= 0) || (d.max !== undefined && v > d.max)) {
        throw new PartBuildError(`hvacRatings: ${key} is a positive number${key === "supplementalHeatKw" ? ", or 0 for none" : ""}${d.max !== undefined ? ` up to ${d.max}` : ""} (got ${describeInvalidValue(v)}).`);
      }
      this.#sharedParam(name, { kind: "number", label: d.label, ...(d.unit ? { unit: d.unit } : {}), min: 0, ...(d.max !== undefined ? { max: d.max } : {}), value: v });
    }
    return this;
  }

  /** A value `hvacRatings` and `energyCodeData` can both state. The same answer twice is one parameter; two answers are refused. */
  #sharedParam(name: string, spec: TypeParameter): void {
    const at = this.typeParams.findIndex((p) => p.name === name);
    if (at < 0) return void this.param(name, spec);
    const [before, now] = [this.typeValues[name], spec.value];
    // `hvacRatings` states an air economizer as yes or no, `energyCodeData` which kind.
    const agree = typeof before !== typeof now && name === HVAC_RATING_PARAMS.economizer ? (statedEconomizerType(before) === "air") === (statedEconomizerType(now) === "air") : before === now;
    if (!agree) throw new PartBuildError(`${name} is ${describeInvalidValue(now)} here and ${describeInvalidValue(before)} in the unit's other product data. Give it once, or the same in both.`);
    if (typeof now !== "string") return;
    this.typeParams.splice(at, 1);
    this.param(name, spec);
  }

  /**
   * The unit's options, fans, dampers and controls as type parameters
   * `mechanical.energyCodeCheck` and the check rule
   * `energy-code-option-missing` read, with the ratings from
   * `hvacRatings`. Give what the submittal states; the check reports the rest
   * as not stated.
   */
  energyCodeData(data: EnergyCodeData): this {
    assertKnownOptions(data, ENERGY_CODE_DATA_OPTIONS, "PartBuilder.energyCodeData");
    const values = energyCodeValues(data, "energyCodeData");
    for (const d of ENERGY_CODE_PARAM_DEFS) {
      const value = values[d.name];
      if (value === undefined) continue;
      this.#sharedParam(d.name, { kind: d.kind, label: d.label, ...(d.unit ? { unit: d.unit } : {}), ...(d.choices ? { choices: d.choices } : {}), ...(d.max !== undefined ? { max: d.max } : {}), value });
    }
    return this;
  }

  /**
   * The unit's published cooling capacity by compressor stage: total and
   * sensible Btu/h at each airflow, entering wet bulb, entering dry bulb and
   * outdoor temperature the manufacturer lists. Every combination of the
   * values listed is required; a missing cell is refused, never filled in.
   * `basis: "net"` needs the indoor fan power the table has deducted.
   * A stage's `subcooling` and `hotGasReheat` hold the tables published for
   * the unit's reheat coil, evaporator and reheat coil together; their
   * sensible may be zero or negative. Each placed unit then takes a
   * `dehumidification_setpoint_rh_pct` value: the room humidity that calls for
   * those modes. It has no default.
   * `thermal.compileEpJson` runs the unit's DX coil from the tables, one speed
   * per stage, and `mechanical.selectUnit` checks loads against them.
   */
  coolingCapacityTables(spec: CoolingCapacityTableSpec): this {
    assertKnownOptions(spec, COOLING_TABLE_OPTIONS, "PartBuilder.coolingCapacityTables");
    spec.stages.forEach((st) => {
      assertKnownOptions(st, COOLING_STAGE_OPTIONS, "PartBuilder.coolingCapacityTables stage");
      for (const mode of [st.subcooling, st.hotGasReheat]) if (mode) assertKnownOptions(mode, COOLING_MODE_OPTIONS, "PartBuilder.coolingCapacityTables mode");
    });
    const built = buildCoolingCapacityTables(spec);
    if (built.issues.length > 0) throw new PartBuildError(`coolingCapacityTables: ${built.issues.slice(0, 5).join(" ")}`);
    this.tableCurves = built.curves;
    this.param(COOLING_TABLE_SOURCE_PARAM, { kind: "text", label: "Cooling capacity source", value: spec.source.trim() });
    built.stageAirflowCfm.forEach((cfm, i) =>
      this.param(coolingStageAirflowParam(i + 1), { kind: "number", label: `Supply airflow, cooling stage ${i + 1}`, unit: "cfm", min: 0, value: cfm }),
    );
    for (const { name, ...def } of SELECTION_BASIS_PARAM_DEFS) this.instanceParam(name, def as InstanceParameter);
    if (spec.stages.some((st) => st.subcooling || st.hotGasReheat)) {
      this.instanceParam(DEHUMIDIFICATION_SETPOINT_PARAM, { kind: "number", label: "Dehumidification setpoint, room RH", unit: "%", min: 1, max: 99 });
    }
    return this;
  }

  /**
   * Copies declared `instanceParams` from an existing `PartTypeDefinition` (or
   * `part_type` element) when not already declared on this builder, so revising
   * an existing part type keeps its instance parameter declarations intact.
   */
  preserveInstanceParams(existing: Pick<PartTypeDefinition, "instanceParams"> | { readonly definition: Pick<PartTypeDefinition, "instanceParams"> }): this {
    const src = "definition" in existing ? existing.definition.instanceParams : existing.instanceParams;
    for (const p of src) {
      if (this.typeParams.some((t) => t.name === p.name) || this.instanceParams.some((i) => i.name === p.name)) continue;
      this.instanceParams.push({ ...p, ...(p.choices ? { choices: [...p.choices] } : {}) });
    }
    return this;
  }

  // -------------------------------------------------------------- internals

  /** A dimension's number at this size (drawn positions; sizes stay parametric in the stored constraints). */
  private readonly num = (d: Dim): number => {
    if (typeof d === "number") return d;
    const value = (n: string): number => {
      const v = this.typeValues[n] ?? paramValue(this.draft(), {}, n);
      if (typeof v === "number") return v;
      if (typeof v === "boolean") return v ? 1 : 0;
      throw new PartBuildError(`Parameter ${n} has no number value.`);
    };
    if (isParamDim(d)) return value(d.param) * (d.scale ?? 1) + (d.add ?? 0);
    if (isFormulaDim(d)) return evaluateFormula(parseFormula(d.formula), value);
    throw new PartBuildError(`Expected a numeric, parameter, or formula dimension (got ${describeInvalidValue(d)}).`);
  };

  /** Where a point is drawn (the solver's start). A dimension that can't be worked out yet is drawn at 0; the kernel's check names it at build. */
  private readonly drawn = (d: Dim): number => {
    try {
      return this.num(d);
    } catch (err) {
      if (err instanceof PartBuildError || err instanceof FormulaError) return 0;
      throw err;
    }
  };

  /**
   * A refused operation can leave partial sketches, planes or loft sections.
   * Restore those append-only drafts so a caller can check headroom and retry.
   * Features and symbols are committed only as the last step of each operation.
   */
  #drawGeometry(draw: () => void): this {
    const sketches = this.sketches.length;
    const profiles = this.profiles.length;
    const planes = this.planes.length;
    const { counter, mostCorners } = this;
    try {
      draw();
    } catch (error) {
      this.sketches.length = sketches;
      this.profiles.length = profiles;
      this.planes.length = planes;
      this.counter = counter;
      this.mostCorners = mostCorners;
      throw error;
    }
    return this;
  }

  private readonly nextId = (prefix: string): string => {
    this.counter++;
    return `${prefix}${this.counter}`;
  };

  private readonly plane = (axis: PlaneAxis, offset: Dim): string => {
    if (isZero(offset)) return BUILTIN_PLANE[axis];
    const key = JSON.stringify(offset);
    const found = this.planes.find((p) => p.axis === axis && JSON.stringify(p.offset) === key);
    if (found) return found.id;
    if (this.planes.length >= PART_LIMITS.planes) throw new PartBuildError(`The part already uses ${this.planes.length} drawing planes, the most it can hold (${PART_LIMITS.planes}); share positions between bodies.`);
    const id = this.nextId("pl");
    this.planes.push({ id, name: `${axis} = ${Math.round(this.drawn(offset))} mm`, axis, offset });
    return id;
  };

  private readonly sketchOn = (planeId: string, name: string): SketchDraft => {
    if (this.sketches.length >= PART_LIMITS.sketches) throw new PartBuildError(`The part already has ${this.sketches.length} sketches, the most it can hold (${PART_LIMITS.sketches}); combine profiles or use pattern.`);
    const s: SketchDraft = { id: this.nextId("sk"), name, plane: planeId, points: [], entities: [], constraints: [] };
    this.sketches.push(s);
    return s;
  };

  private readonly point = (s: SketchDraft, u: Dim, v: Dim): string => {
    const id = `${s.id}p${s.points.length + 1}`;
    s.points.push({ id, u: this.drawn(u), v: this.drawn(v) });
    s.constraints.push({ kind: "fix", point: id, u, v });
    return id;
  };

  private readonly line = (s: SketchDraft, a: string, b: string, construction = false): string => {
    const id = `${s.id}e${s.entities.length + 1}`;
    s.entities.push({ kind: "line", id, a, b, ...(construction ? { construction: true } : {}) });
    return id;
  };

  private readonly arc = (s: SketchDraft, center: string, from: string, to: string): string => {
    const id = `${s.id}e${s.entities.length + 1}`;
    s.entities.push({ kind: "arc", id, center, start: from, end: to });
    return id;
  };

  /** Writes one outline into a sketch, shifted by (du, dv); returns its edge ids, in order. */
  private readonly shape = (s: SketchDraft, shape: Shape, du: Dim, dv: Dim): string[] => {
    const P = (u: Dim, v: Dim) => this.point(s, sum(u, du), sum(v, dv));
    if (shape.kind === "circle") {
      const c = P(shape.cx, shape.cy);
      const id = `${s.id}e${s.entities.length + 1}`;
      s.entities.push({ kind: "circle", id, center: c, radius: shape.r });
      return [id];
    }
    if (shape.kind === "rect") {
      const x0 = sum(shape.cx, scaled(shape.w, -0.5));
      const x1 = sum(shape.cx, scaled(shape.w, 0.5));
      const y0 = sum(shape.cy, scaled(shape.h, -0.5));
      const y1 = sum(shape.cy, scaled(shape.h, 0.5));
      if (!shape.corner) {
        const ps = [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)];
        return ps.map((p, i) => this.line(s, p, ps[(i + 1) % 4] as string));
      }
      const r = shape.corner.size;
      const w = this.num(shape.w);
      const h = this.num(shape.h);
      if (!(this.num(r) * 2 < Math.min(w, h))) throw new PartBuildError(`A ${shape.corner.kind} of ${Math.round(this.num(r))} mm doesn't fit a ${Math.round(w)} x ${Math.round(h)} mm rectangle.`);
      const rn = neg(r);
      // Counter-clockwise from the bottom edge: side, corner, side, corner, ...
      const b0 = P(sum(x0, r), y0);
      const b1 = P(sum(x1, rn), y0);
      const r0 = P(x1, sum(y0, r));
      const r1 = P(x1, sum(y1, rn));
      const t0 = P(sum(x1, rn), y1);
      const t1 = P(sum(x0, r), y1);
      const l0 = P(x0, sum(y1, rn));
      const l1 = P(x0, sum(y0, r));
      const corner = (from: string, to: string, cu: Dim, cv: Dim) => (shape.corner?.kind === "fillet" ? this.arc(s, P(cu, cv), from, to) : this.line(s, from, to));
      return [
        this.line(s, b0, b1),
        corner(b1, r0, sum(x1, rn), sum(y0, r)),
        this.line(s, r0, r1),
        corner(r1, t0, sum(x1, rn), sum(y1, rn)),
        this.line(s, t0, t1),
        corner(t1, l0, sum(x0, r), sum(y1, rn)),
        this.line(s, l0, l1),
        corner(l1, b0, sum(x0, r), sum(y0, r)),
      ];
    }
    const pts = shape.pts;
    const n = pts.length;
    this.mostCorners = Math.max(this.mostCorners, n);
    if (!shape.corner) {
      const ids = pts.map(([u, v]) => P(u, v));
      return ids.map((p, i) => this.line(s, p, ids[(i + 1) % n] as string));
    }
    // Each corner trimmed back by its fillet's tangent length (or the chamfer), joined by an arc or a line.
    const size = shape.corner.size;
    const cut: Array<{ a: readonly [number, number]; b: readonly [number, number]; c?: readonly [number, number]; left: boolean }> = [];
    for (let i = 0; i < n; i++) {
      const p = pts[i] as readonly [number, number];
      const prev = pts[(i + n - 1) % n] as readonly [number, number];
      const next = pts[(i + 1) % n] as readonly [number, number];
      const l1 = Math.hypot(p[0] - prev[0], p[1] - prev[1]);
      const l2 = Math.hypot(next[0] - p[0], next[1] - p[1]);
      const d1 = [(p[0] - prev[0]) / l1, (p[1] - prev[1]) / l1] as const;
      const d2 = [(next[0] - p[0]) / l2, (next[1] - p[1]) / l2] as const;
      const crossZ = d1[0] * d2[1] - d1[1] * d2[0];
      const turn = Math.acos(Math.max(-1, Math.min(1, d1[0] * d2[0] + d1[1] * d2[1])));
      const t = shape.corner.kind === "fillet" ? size * Math.tan(turn / 2) : size;
      if (t > Math.min(l1, l2) / 2 + 1e-6) throw new PartBuildError(`Corner ${i + 1}'s ${shape.corner.kind} of ${size} mm doesn't fit its sides.`);
      const a = [p[0] - d1[0] * t, p[1] - d1[1] * t] as const;
      const b = [p[0] + d2[0] * t, p[1] + d2[1] * t] as const;
      const left = crossZ > 0;
      const nrm = left ? ([-d1[1], d1[0]] as const) : ([d1[1], -d1[0]] as const);
      cut.push({ a, b, ...(shape.corner.kind === "fillet" && Math.abs(crossZ) > 1e-9 ? { c: [a[0] + nrm[0] * size, a[1] + nrm[1] * size] as const } : {}), left });
    }
    const edges: string[] = [];
    const starts = cut.map((k) => P(k.a[0], k.a[1]));
    const ends = cut.map((k) => P(k.b[0], k.b[1]));
    for (let i = 0; i < n; i++) {
      const k = cut[i] as (typeof cut)[number];
      const a = starts[i] as string;
      const b = ends[i] as string;
      if (k.c) edges.push(k.left ? this.arc(s, P(k.c[0], k.c[1]), a, b) : this.arc(s, P(k.c[0], k.c[1]), b, a));
      else edges.push(this.line(s, a, b));
      edges.push(this.line(s, b, starts[(i + 1) % n] as string));
    }
    return edges;
  };

  /** A profile drawn on a plane square to `axis` at `offset`, shifted by (du, dv); returns its id. */
  private readonly profileOn = (profile: Profile, axis: PlaneAxis, offset: Dim, label: string, du: Dim = 0, dv: Dim = 0): string => {
    const s = this.sketchOn(this.plane(axis, offset), label);
    const outer = this.shape(s, profile.outline, du, dv);
    const holes = profile.holes.map((h) => ({ edges: this.shape(s, h, du, dv) }));
    const id = this.nextId("pr");
    this.profiles.push({ id, name: label, sketch: s.id, outer: { edges: outer }, ...(holes.length > 0 ? { holes } : {}) });
    return id;
  };

  private readonly body = (feature: PartFeature2): void => {
    if (this.features.some((f) => f.id === feature.id)) throw new PartBuildError(`A body named ${feature.id} already exists.`);
    if (this.features.length >= PART_LIMITS.features) throw new PartBuildError(`The part already has ${this.features.length} features, the most it can hold (${PART_LIMITS.features}); use pattern for repeats.`);
    this.features.push(feature);
    this.lastIds = [feature.id];
  };

  private readonly base = (o: BodyOptions, fallbackName: string) => {
    const id = o.id ?? this.nextId("f");
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(id)) throw new PartBuildError(`Body id ${id}: start with a letter; letters, digits, - and _.`);
    return { id, name: fallbackName, operation: o.cut ? ("cut" as const) : ("join" as const), ...(o.show ? { visibility: [...o.show] } : {}), ...(o.material ? { material: o.material } : {}) };
  };

  private readonly setEnvelope = (e: NonNullable<PartBuilder["envelope"]>): void => {
    this.envelope ??= e;
  };

  // -------------------------------------------------------------- bodies

  /**
   * Push a profile straight out of its view: plan profiles go up, front ones
   * toward the front (+x), side ones to the left (+y). `at` is where the
   * drawing plane sits along that direction; `from` and `to` are measured from it.
   */
  extrude(profile: Profile, spec: { readonly on?: View; readonly at?: Length; readonly from?: Length; readonly to: Length } & BodyOptions): this {
    assertKnownOptions(spec, PART_EXTRUDE_OPTIONS, "PartBuilder.extrude");
    const on = spec.on ?? "plan";
    const axis = VIEW_AXIS[on];
    const at = spec.at === undefined ? 0 : mm(spec.at, "Plane position");
    const from = spec.from === undefined ? 0 : mm(spec.from, "From");
    const to = mm(spec.to, "To");
    // The side plane's normal points right (-y); "to the left" is negative along it.
    const [start, end] = on === "side" ? [neg(to), neg(from)] : [from, to];
    return this.#drawGeometry(() => {
      const base = this.base(spec, `Extrude (${on})`);
      const pr = this.profileOn(profile, axis, at, `${base.name} profile`);
      this.body({ kind: "extrude", ...base, profile: pr, start, end });
    });
  }

  /** `extrude` that removes material: openings, recesses, holes through a casing. */
  cut(profile: Profile, spec: { readonly on?: View; readonly at?: Length; readonly from?: Length; readonly to: Length } & Omit<BodyOptions, "cut">): this {
    assertKnownOptions(spec, PART_CUT_OPTIONS, "PartBuilder.cut");
    return this.extrude(profile, { ...spec, cut: true });
  }

  /** Turn a profile about a line in the same view (`axis` from one point to another): round bodies, domes, bells, nozzles. */
  revolve(profile: Profile, spec: { readonly on?: View; readonly at?: Length; readonly axis: readonly [readonly [Length, Length], readonly [Length, Length]]; readonly angle?: number; readonly startAngle?: number } & BodyOptions): this {
    assertKnownOptions(spec, PART_REVOLVE_OPTIONS, "PartBuilder.revolve");
    const on = spec.on ?? "front";
    const at = spec.at === undefined ? 0 : mm(spec.at, "Plane position");
    return this.#drawGeometry(() => {
      const base = this.base(spec, `Revolve (${on})`);
      const pr = this.profileOn(profile, VIEW_AXIS[on], at, `${base.name} profile`);
      const sketch = this.sketches[this.sketches.length - 1] as SketchDraft;
      const a = this.point(sketch, mm(spec.axis[0][0], "Axis"), mm(spec.axis[0][1], "Axis"));
      const b = this.point(sketch, mm(spec.axis[1][0], "Axis"), mm(spec.axis[1][1], "Axis"));
      const axisLine = this.line(sketch, a, b, true);
      const startAngle = spec.startAngle ?? 0;
      this.body({ kind: "revolve", ...base, profile: pr, axis: axisLine, startAngle, endAngle: startAngle + (spec.angle ?? 360) });
    });
  }

  /**
   * Carry a profile along a path of straights and bends (an elbow, an offset,
   * a coil return). The profile is drawn across the path where it starts, in
   * the coordinates of the plane square to that heading (plan +x heading: y
   * right, z up), centred on the path.
   */
  sweep(profile: Profile, path: SweepPath, opts: BodyOptions = {}): this {
    if (path.segments.length === 0) throw new PartBuildError("A sweep path needs at least one straight or bend.");
    const axis = VIEW_AXIS[path.on];
    const at = path.at === undefined ? 0 : fixed(path.at, "Path plane position");
    const frame = planeFrame(axis, at);
    return this.#drawGeometry(() => {
      const base = this.base(opts, `Sweep (${path.on})`);
      const s = this.sketchOn(this.plane(axis, at), `${base.name} path`);
      let u = fixed(path.start[0], "Path start");
      let v = fixed(path.start[1], "Path start");
      let dir: [number, number] = path.heading === "right" ? [1, 0] : path.heading === "left" ? [-1, 0] : path.heading === "up" ? [0, 1] : [0, -1];
      const startHeading = dir;
      let cur = this.point(s, u, v);
      const edges: string[] = [];
      for (const [i, seg] of path.segments.entries()) {
        if ("straight" in seg) {
          const L = fixed(seg.straight, `Path straight ${i + 1}`);
          if (!(L > 0)) throw new PartBuildError(`Path straight ${i + 1} has no length.`);
          u += dir[0] * L;
          v += dir[1] * L;
          const next = this.point(s, u, v);
          edges.push(this.line(s, cur, next));
          cur = next;
        } else {
          const r = fixed(seg.bend.radius, `Path bend ${i + 1} radius`);
          const ang = seg.bend.angle;
          if (!(r > 0) || !(ang > 0) || ang > 180) throw new PartBuildError(`Path bend ${i + 1} needs a radius and an angle between 0 and 180 degrees.`);
          const left = seg.bend.turn === "left";
          const n: [number, number] = left ? [-dir[1], dir[0]] : [dir[1], -dir[0]];
          const cu = u + n[0] * r;
          const cv = v + n[1] * r;
          const rad = ((left ? 1 : -1) * ang * Math.PI) / 180;
          const ru = u - cu;
          const rv = v - cv;
          u = cu + ru * Math.cos(rad) - rv * Math.sin(rad);
          v = cv + ru * Math.sin(rad) + rv * Math.cos(rad);
          dir = [dir[0] * Math.cos(rad) - dir[1] * Math.sin(rad), dir[0] * Math.sin(rad) + dir[1] * Math.cos(rad)];
          const next = this.point(s, u, v);
          const c = this.point(s, cu, cv);
          // Arcs run counter-clockwise from start to end as drawn; a right turn is drawn end to start.
          edges.push(left ? this.arc(s, c, cur, next) : this.arc(s, c, next, cur));
          cur = next;
        }
      }
      // The profile on the plane square to the start heading, through the start point.
      const p0 = fixedPoint(frame, fixed(path.start[0], "Path start"), fixed(path.start[1], "Path start"));
      const t = [frame.uAxis[0] * startHeading[0] + frame.vAxis[0] * startHeading[1], frame.uAxis[1] * startHeading[0] + frame.vAxis[1] * startHeading[1], frame.uAxis[2] * startHeading[0] + frame.vAxis[2] * startHeading[1]] as const;
      const profAxis: PlaneAxis = Math.abs(t[0]) > 0.5 ? "x" : Math.abs(t[1]) > 0.5 ? "y" : "z";
      const k = profAxis === "x" ? 0 : profAxis === "y" ? 1 : 2;
      const pf = planeFrame(profAxis, p0[k] ?? 0);
      const du = p0[0] * pf.uAxis[0] + p0[1] * pf.uAxis[1] + p0[2] * pf.uAxis[2];
      const dv = p0[0] * pf.vAxis[0] + p0[1] * pf.vAxis[1] + p0[2] * pf.vAxis[2];
      const pr = this.profileOn(profile, profAxis, Math.round((p0[k] ?? 0) * 1000) / 1000, `${base.name} profile`, Math.round(du * 1000) / 1000, Math.round(dv * 1000) / 1000);
      this.body({ kind: "sweep", ...base, profile: pr, path: { sketch: s.id, edges } });
    });
  }

  /**
   * A solid through two or more sections (a rectangle-to-round transition, a
   * hood, a cone): each section a profile on its own plane, in order.
   * Neighbouring sections with the same number of corners are joined corner
   * to corner, so a rectangle to a rectangle has four flat sides; others are
   * matched by distance round each outline.
   */
  loft(sections: readonly { readonly profile: Profile; readonly on?: View; readonly at: Length }[], opts: BodyOptions = {}): this {
    assertKnownOptions(opts, PART_BODY_OPTIONS, "PartBuilder.loft");
    if (sections.length < 2) throw new PartBuildError("A loft needs two or more sections.");
    return this.#drawGeometry(() => {
      const base = this.base(opts, "Loft");
      const ids = sections.map((sec, i) => {
        assertKnownOptions(sec, PART_LOFT_SECTION_OPTIONS, `PartBuilder.loft section ${i + 1}`);
        if (sec.profile.holes.length > 0) throw new PartBuildError(`Loft section ${i + 1} has holes; a section is one outline (cut the hole after).`);
        return this.profileOn(sec.profile, VIEW_AXIS[sec.on ?? "plan"], mm(sec.at, `Section ${i + 1} position`), `${base.name} section ${i + 1}`);
      });
      this.body({ kind: "loft", ...base, profiles: ids });
    });
  }

  /** A box standing on the base, centred on the insertion point unless `at` (its centre on plan, and its base height) says otherwise. The first box is the part's envelope: faces for connectors are its faces. */
  box(size: { readonly length: Length; readonly width: Length; readonly height: Length }, at?: { readonly x?: Length; readonly y?: Length; readonly base?: Length } & BodyOptions): this {
    assertKnownOptions(size, PART_BOX_SIZE_OPTIONS, "PartBuilder.box");
    if (at !== undefined) assertKnownOptions(at, PART_BOX_AT_OPTIONS, "PartBuilder.box at");
    const L = mm(size.length, "Length");
    const W = mm(size.width, "Width");
    const H = mm(size.height, "Height");
    const base = at?.base === undefined ? 0 : mm(at.base, "Base");
    const x = at?.x === undefined ? 0 : mm(at.x, "x");
    const y = at?.y === undefined ? 0 : mm(at.y, "y");
    this.extrude(rectProfile(L, W, { center: [x, y] }), { ...bodyOpts(at), on: "plan", from: base, to: sum(base, H) });
    this.setEnvelope({ length: L, width: W, height: H, x, y, base });
    return this;
  }

  /** A cylinder along `axis` (default `"z"`, standing on the base). Accepts `length` or `height`, and either `base` (bottom elevation) or `z` (centre elevation). */
  cylinder(spec: { readonly diameter: Length; readonly length?: Length; readonly height?: Length; readonly axis?: "x" | "y" | "z" }, at?: { readonly x?: Length; readonly y?: Length; readonly z?: Length; readonly base?: Length } & BodyOptions): this {
    assertKnownOptions(spec, PART_CYLINDER_SPEC_OPTIONS, "PartBuilder.cylinder");
    if (at !== undefined) assertKnownOptions(at, PART_CYLINDER_AT_OPTIONS, "PartBuilder.cylinder at");
    if (at?.base !== undefined && at?.z !== undefined) {
      throw new PartBuildError("Cylinder takes either base (bottom elevation) or z (center elevation), not both.");
    }
    const axis = spec.axis ?? "z";
    if (axis !== "x" && axis !== "y" && axis !== "z") {
      throw new PartBuildError(`Cylinder axis must be "x", "y", or "z" (got ${describeInvalidValue(axis)}).`);
    }
    const rawLength = spec.length !== undefined ? spec.length : spec.height;
    if (rawLength === undefined) {
      throw new PartBuildError("Cylinder requires length (or height).");
    }
    const D = mm(spec.diameter, "Diameter");
    const L = mm(rawLength, spec.length !== undefined ? "Length" : "Height");
    const x = at?.x === undefined ? 0 : mm(at.x, "x");
    const y = at?.y === undefined ? 0 : mm(at.y, "y");
    const half = scaled(L, 0.5);
    const opts = bodyOpts(at);
    let zBase: Dim;
    if (at?.base !== undefined) {
      const baseVal = mm(at.base, "Base");
      zBase = baseVal;
      if (axis === "z") {
        this.extrude(circleProfile(D, { center: [x, y] }), { ...opts, on: "plan", from: baseVal, to: sum(baseVal, L) });
      } else {
        const zc = sum(baseVal, scaled(D, 0.5));
        if (axis === "x") this.extrude(circleProfile(D, { center: [y, zc] }), { ...opts, on: "front", from: sum(x, neg(half)), to: sum(x, half) });
        else this.extrude(circleProfile(D, { center: [x, zc] }), { ...opts, on: "side", from: sum(y, neg(half)), to: sum(y, half) });
      }
    } else {
      const zc = at?.z === undefined ? (axis === "z" ? half : scaled(D, 0.5)) : mm(at.z, "z");
      if (axis === "z") this.extrude(circleProfile(D, { center: [x, y] }), { ...opts, on: "plan", from: sum(zc, neg(half)), to: sum(zc, half) });
      else if (axis === "x") this.extrude(circleProfile(D, { center: [y, zc] }), { ...opts, on: "front", from: sum(x, neg(half)), to: sum(x, half) });
      else this.extrude(circleProfile(D, { center: [x, zc] }), { ...opts, on: "side", from: sum(y, neg(half)), to: sum(y, half) });
      zBase = sum(zc, neg(axis === "z" ? half : scaled(D, 0.5)));
    }
    this.setEnvelope(axis === "z" ? { length: D, width: D, height: L, x, y, base: zBase } : axis === "x" ? { length: L, width: D, height: D, x, y, base: zBase } : { length: D, width: L, height: D, x, y, base: zBase });
    return this;
  }

  /**
   * A taper along x between two rectangular openings (both width and height
   * change), centred on one axis unless `offset` moves the outlet (y, z): the
   * body between two openings of different sizes, its four sides flat.
   */
  transition(spec: { readonly length: Length; readonly fromWidth: Length; readonly toWidth: Length; readonly height?: Length; readonly fromHeight?: Length; readonly toHeight?: Length; readonly offset?: readonly [Length, Length] } & BodyOptions): this {
    assertKnownOptions(spec, PART_TRANSITION_OPTIONS, "PartBuilder.transition");
    const L = mm(spec.length, "Length");
    const W1 = mm(spec.fromWidth, "From width");
    const W2 = mm(spec.toWidth, "To width");
    const shared = spec.height === undefined ? undefined : mm(spec.height, "Height");
    const H1 = spec.fromHeight === undefined ? shared : mm(spec.fromHeight, "From height");
    const H2 = spec.toHeight === undefined ? shared : mm(spec.toHeight, "To height");
    if (H1 === undefined || H2 === undefined) throw new PartBuildError("A transition needs a height, or a from height and a to height.");
    const dy = spec.offset ? mm(spec.offset[0], "Outlet offset") : 0;
    const dz = spec.offset ? mm(spec.offset[1], "Outlet offset") : 0;
    const both = (a: Dim, b: Dim, f: (x: number, y: number) => number, formula: string): Dim => (typeof a === "number" && typeof b === "number" ? f(a, b) : { formula: `${formula}(${term(a)}, ${term(b)})` });
    const Hmax = both(H1, H2, Math.max, "max");
    const mid = scaled(Hmax, 0.5);
    const half = scaled(L, 0.5);
    this.loft(
      [
        { profile: rectProfile(W1, H1, { center: [0, mid] }), on: "front", at: neg(half) },
        { profile: rectProfile(W2, H2, { center: [dy, sum(mid, dz)] }), on: "front", at: half },
      ],
      bodyOpts(spec),
    );
    this.setEnvelope({ length: L, width: both(W1, W2, Math.max, "max"), height: Hmax, x: 0, y: 0, base: 0 });
    return this;
  }

  /** Repeat earlier bodies (by id, or "last") in a line or around an axis: fins, louvre blades, bolt circles, fan blades. */
  pattern(ids: readonly string[] | "last", spec: { readonly along: "x" | "y" | "z"; readonly count: number; readonly spacing: Length } | { readonly around: "x" | "y" | "z"; readonly count: number; readonly angle?: number; readonly center?: readonly [Length, Length, Length] }, opts: { readonly id?: string } = {}): this {
    const features = this.refs(ids);
    const id = opts.id ?? this.nextId("f");
    if (!Number.isInteger(spec.count) || spec.count < 1 || spec.count > 200) throw new PartBuildError("A pattern's count is a whole number from 1 to 200.");
    const arrangement: Extract<PartFeature2, { kind: "pattern" }>["arrangement"] =
      "along" in spec
        ? { kind: "linear", axis: spec.along, count: spec.count, spacing: mm(spec.spacing, "Spacing") }
        : { kind: "circular", axis: spec.around, count: spec.count, angle: spec.angle ?? 360, center: { x: spec.center ? mm(spec.center[0], "Centre") : 0, y: spec.center ? mm(spec.center[1], "Centre") : 0, z: spec.center ? mm(spec.center[2], "Centre") : 0 } };
    this.body({ kind: "pattern", id, name: "Pattern", features, arrangement });
    return this;
  }

  /** A mirrored copy of earlier bodies across the plane square to an axis (`at` along it; default the centre). */
  mirror(ids: readonly string[] | "last", spec: { readonly across: "x" | "y" | "z"; readonly at?: Length }, opts: { readonly id?: string } = {}): this {
    const features = this.refs(ids);
    return this.#drawGeometry(() => {
      const id = opts.id ?? this.nextId("f");
      this.body({ kind: "mirror", id, name: "Mirror", features, plane: this.plane(spec.across, spec.at === undefined ? 0 : mm(spec.at, "Mirror plane")) });
    });
  }

  private readonly refs = (ids: readonly string[] | "last"): string[] => {
    const list = ids === "last" ? this.lastIds : [...ids];
    if (list.length === 0) throw new PartBuildError("Name the bodies to repeat (their ids), or draw one first and say \"last\".");
    for (const r of list) if (!this.features.some((f) => f.id === r)) throw new PartBuildError(`There is no body ${r} to repeat.`);
    return list;
  };

  /**
   * A body from a vendor's glTF or OBJ file, pinned by its content hash: the
   * library file the host reads (sanitized and size-capped) and draws. `at`
   * is where the file's origin goes; `turn` turns it about z, degrees.
   */
  importBody(body: ImportedBodyRef, at: { readonly x?: Length; readonly y?: Length; readonly z?: Length; readonly turn?: number } = {}, opts: BodyOptions = {}): this {
    assertKnownOptions(at, PART_IMPORT_BODY_AT_OPTIONS, "PartBuilder.importBody at");
    assertKnownOptions(opts, PART_BODY_OPTIONS, "PartBuilder.importBody");
    const base = this.base(opts, `Imported ${body.format} body`);
    this.body({ kind: "imported", ...base, body, at: { x: at.x === undefined ? 0 : mm(at.x, "x"), y: at.y === undefined ? 0 : mm(at.y, "y"), z: at.z === undefined ? 0 : mm(at.z, "z") }, ...(at.turn !== undefined ? { rotationDeg: at.turn } : {}) });
    return this;
  }

  /**
   * Lines, shapes, fills, masks, and text drawings use instead of the solid at
   * some detail levels: a paper-scaled schematic symbol (`units: "paper"`,
   * `mask: true`), a coarse plan rectangle with an X, or a shaded emergency
   * indicator (`filled: true`). At a level with no symbol for the view,
   * drawings show the solid seen from that side.
   */
  symbol(
    levels: DetailLevel | readonly DetailLevel[],
    draw: {
      readonly shapes?: readonly Profile[];
      readonly lines?: readonly (readonly [readonly [Length, Length], readonly [Length, Length]])[];
      readonly texts?: readonly { readonly at: readonly [Length, Length]; readonly text: string; readonly heightMm?: number; readonly anchor?: "start" | "middle" | "end" }[];
      /** "model" (default) or "paper" (annotative paper mm, scaled automatically by the view's scale). */
      readonly units?: "model" | "paper";
      /** Minimum plotted paper span (mm) when `units` is "model": draws true physical size when larger, scales up uniformly around (0, 0) when zoomed out. */
      readonly minPaperMm?: number;
      readonly pen?: "thin" | "medium" | "wide" | "heavy";
      /** Solid black fill on closed shapes (e.g. half-switched or emergency indicators). */
      readonly filled?: boolean;
      /** Opaque white mask behind the symbol so background lines and wires never bleed through. */
      readonly mask?: boolean;
    },
    view: "plan" | "below" = "plan",
  ): this {
    assertKnownOptions(draw, PART_SYMBOL_DRAW_OPTIONS, "PartBuilder.symbol");
    const hasGeom = (draw.shapes?.length ?? 0) > 0 || (draw.lines?.length ?? 0) > 0;
    const hasTexts = (draw.texts?.length ?? 0) > 0;
    if (!hasGeom && !hasTexts) throw new PartBuildError("A symbol needs shapes, lines, or texts.");
    return this.#drawGeometry(() => {
      let sketchId: string | undefined;
      if (hasGeom) {
        const s = this.sketchOn("base", `${view} symbol`);
        for (const p of draw.shapes ?? []) {
          this.shape(s, p.outline, 0, 0);
          for (const h of p.holes) this.shape(s, h, 0, 0);
        }
        for (const [a, b] of draw.lines ?? []) this.line(s, this.point(s, mm(a[0], "Line"), mm(a[1], "Line")), this.point(s, mm(b[0], "Line"), mm(b[1], "Line")));
        sketchId = s.id;
      }
      const texts = draw.texts?.map((t) => ({
        at: [mm(t.at[0], "Symbol text x"), mm(t.at[1], "Symbol text y")] as [Dim, Dim],
        text: t.text,
        heightMm: t.heightMm ?? 1.8,
        ...(t.anchor !== undefined ? { anchor: t.anchor } : {}),
      }));
      this.symbols.push({
        id: this.nextId("sy"),
        name: `${view} symbol`,
        view,
        detailLevels: typeof levels === "string" ? [levels] : [...levels],
        ...(sketchId !== undefined ? { sketch: sketchId } : {}),
        ...(draw.units !== undefined ? { units: draw.units } : {}),
        ...(draw.minPaperMm !== undefined ? { minPaperMm: draw.minPaperMm } : {}),
        ...(draw.pen !== undefined ? { pen: draw.pen } : {}),
        ...(draw.filled ? { filled: true } : {}),
        ...(draw.mask ? { mask: true } : {}),
        ...(texts && texts.length > 0 ? { texts } : {}),
      });
    });
  }

  /**
   * Attach a registered symbol from `SYMBOL_POINT` (e.g. `"electrical.plan_gfci"`,
   * `"electrical.plan_switch"`, `"electrical.plan_occ_sensor"`) at the chosen
   * detail levels instead of drawing the solid.
   */
  symbolRef(levels: DetailLevel | readonly DetailLevel[], symbolId: string, view: "plan" | "below" = "plan"): this {
    if (!symbolId.trim()) throw new PartBuildError("A symbol reference needs a non-empty symbolId.");
    this.symbols.push({
      id: this.nextId("sy"),
      name: `${view} symbol (${symbolId})`,
      view,
      detailLevels: typeof levels === "string" ? [levels] : [...levels],
      symbolId,
    });
    return this;
  }

  /** Space kept clear in front of a face (service access, combustibles, working space, airflow); never solid. */
  clearance(zone: ClearanceSpec): this {
    assertKnownOptions(zone, PART_CLEARANCE_OPTIONS, "PartBuilder.clearance");
    if (!(CLEARANCE_FACES as readonly string[]).includes(zone.face)) throw new PartBuildError(`A clearance goes on a face: ${CLEARANCE_FACES.join(", ")}.`);
    let purpose = zone.purpose;
    if (purpose === "airflow") {
      const table = clearancePurposeTable();
      if (!table.has("airflow") && table.has("mechanical.airflow")) {
        purpose = "mechanical.airflow";
      }
    }
    this.clearances.push({
      id: zone.id,
      name: zone.name,
      purpose,
      face: zone.face,
      depth: mm(zone.depth, `${zone.name} depth`),
      ...(zone.width !== undefined ? { width: mm(zone.width, `${zone.name} width`) } : {}),
      ...(zone.height !== undefined ? { height: mm(zone.height, `${zone.name} height`) } : {}),
      ...(zone.offset !== undefined ? { offset: mm(zone.offset, `${zone.name} offset`) } : {}),
      ...(zone.fromFloor !== undefined ? { fromFloor: zone.fromFloor } : {}),
      ...(zone.depthFromFace !== undefined ? { depthFromFace: zone.depthFromFace } : {}),
      ...(zone.basis ? { basis: { ...zone.basis } } : {}),
      ...(zone.excludes !== undefined ? { excludes: zone.excludes } : {}),
      ...(zone.toStructure !== undefined ? { toStructure: zone.toStructure } : {}),
      ...(zone.endsAtSuspendedCeiling !== undefined ? { endsAtSuspendedCeiling: zone.endsAtSuspendedCeiling } : {}),
      ...(zone.cite !== undefined ? { cite: zone.cite } : {}),
    });
    return this;
  }

  // -------------------------------------------------------------- connectors

  /**
   * A connector on a face, pointing out of it. `of: "envelope"` (default):
   * the first box, cylinder or transition; `of: "body"`: the box around
   * everything built so far. Accepts `role` (`"source" | "load" | "passthrough"`)
   * and `openAsDesigned` (`true` for ports intentionally open to atmosphere/space).
   * Up to 96 physical ports per type. Assign a unique id and offset to each entry.
   */
  connector(face: Face, c: ConnectorOnFace, of: "envelope" | "body" = "envelope"): this {
    assertKnownOptions(c, PART_CONNECTOR_ON_FACE_OPTIONS, "PartBuilder.connector");
    const env = of === "body" ? this.bodyBox() : this.envelope;
    if (!env) throw new PartBuildError(of === "body" ? `Connector ${c.id} goes on a face of the part: draw a body first.` : `Connector ${c.id} goes on a face of the part: draw a box, cylinder or transition first.`);
    const [u, v] = c.offset ? [mm(c.offset[0], `${c.label} offset`), mm(c.offset[1], `${c.label} offset`)] : [0, 0];
    const midZ = sum(env.base, scaled(env.height, 0.5));
    const top = sum(env.base, env.height);
    const position: [Dim, Dim, Dim] =
      face === "top" ? [sum(env.x, u), sum(env.y, v), top]
      : face === "bottom" ? [sum(env.x, u), sum(env.y, v), env.base]
      : face === "front" ? [sum(env.x, scaled(env.length, 0.5)), sum(env.y, u), sum(midZ, v)]
      : face === "back" ? [sum(env.x, scaled(env.length, -0.5)), sum(env.y, u), sum(midZ, v)]
      : face === "left" ? [sum(env.x, u), sum(env.y, scaled(env.width, 0.5)), sum(midZ, v)]
      : [sum(env.x, u), sum(env.y, scaled(env.width, -0.5)), sum(midZ, v)];
    this.addConnector(c, position, face);
    return this;
  }

  /**
   * A connector at an exact point of the part (its local frame: x to the front,
   * y to the left, z up). Set `facing` to a face or outward XYZ vector. Accepts `role`
   * (`"source" | "load" | "passthrough"`) and `openAsDesigned`.
   */
  connectorAt(c: ConnectorAtSpec): this {
    assertKnownOptions(c, PART_CONNECTOR_AT_OPTIONS, "PartBuilder.connectorAt");
    this.addConnector(c, [mm(c.at[0], `${c.label} x`), mm(c.at[1], `${c.label} y`), mm(c.at[2], `${c.label} z`)], c.facing);
    return this;
  }

  private readonly addConnector = (c: Omit<ConnectorOnFace, "offset">, position: [Dim, Dim, Dim], facing: ConnectorAtSpec["facing"]): void => {
    const { direction: normal, width: widthAxis } = portFrame(facing, c);
    const sized = (l: Length | undefined, what: string) => (l === undefined ? undefined : mm(l, `${c.label} ${what}`));
    const width = sized(c.width, "width");
    const height = sized(c.height, "height");
    const diameter = sized(c.diameter, "diameter");
    const rating = connectorVoltage(c.voltage, c.label);
    this.connectors.push({
      id: c.id,
      label: c.label,
      domain: connectorDomainSchema.parse(c.domain),
      systemKind: c.systemKind,
      position,
      direction: [...normal],
      shape: c.shape,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(diameter !== undefined ? { diameter } : {}),
      ...(c.flow !== undefined ? { flow: c.flow } : {}),
      ...rating,
      ...(c.poles !== undefined ? { poles: c.poles } : {}),
      ...(c.loadClass !== undefined ? { loadClass: c.loadClass } : {}),
      ...(c.continuous !== undefined ? { continuous: c.continuous } : {}),
      ...(c.motorHp !== undefined ? { motorHp: c.motorHp } : {}),
      ...(c.intake !== undefined ? { intake: c.intake } : {}),
      ...(c.values !== undefined ? { values: { ...c.values, ...rating.values } } : {}),
      ...(c.flowDirection ? { flowDirection: c.flowDirection } : {}),
      ...(c.role ? { role: c.role } : {}),
      ...(c.openAsDesigned !== undefined ? { openAsDesigned: c.openAsDesigned } : {}),
      ...(c.shape === "rect" ? { widthAxis: [...widthAxis] } : {}),
      ...(c.endType ? { endType: c.endType } : {}),
    });
  };

  /** The box around every body built so far, at this size (numbers). */
  private readonly bodyBox = (): NonNullable<PartBuilder["envelope"]> | null => {
    if (this.features.length === 0) return null;
    const b = localBounds(resolveGeometry(this.draftWith([])));
    if (!Number.isFinite(b.min[0])) return null;
    const r = (n: number) => Math.round(n * 1000) / 1000;
    return { length: r(b.max[0] - b.min[0]), width: r(b.max[1] - b.min[1]), height: r(b.max[2] - b.min[2]), x: r((b.min[0] + b.max[0]) / 2), y: r((b.min[1] + b.max[1]) / 2), base: r(b.min[2]) };
  };

  // -------------------------------------------------------------- finish

  /**
   * Adds annotative or model-space 2D plan symbol primitives directly to the
   * part type (`circle`, `rect`, `line`, `arc`, `polyline`, `text`), with full
   * support for `units: "paper"`, `minPaperMm`, `fill: "mask" | "solid"`,
   * `when` parameter conditions, `mask: true` text wipeouts, and `upright` /
   * `uprightOffset` wall-safe orientation.
   *
   * Ergonomic normalizations:
   * - `polyline` omits `closed` → defaults to `false`.
   * - `rect` with `{ min: [x1, y1], max: [x2, y2] }` → normalized to `center` + `size`.
   */
  planSymbol(primitives: readonly PlanSymbolPrimitive[]): this {
    for (const p of primitives) this.planSymbols.push(normalizePlanSymbolPrimitive(p));
    return this;
  }

  /**
   * The kernel's part-type definition, checked with the kernel's schema and
   * part rules (the words a save would refuse with). Connector placement
   * warnings come back beside it, as the part editor shows them.
   */
  build(): PartTypeDefinition {
    return this.check().definition;
  }

  /**
   * How much of each part limit this part uses so far, and what is left:
   * sketches, profiles, features and drawing planes, the most corners of
   * one polygon and the most edges of one outline. `tightest` names the
   * limit with the least room left.
   */
  headroom(): PartHeadroom {
    const loops = this.profiles.flatMap((p) => [p.outer, ...(p.holes ?? [])]);
    const used: Record<PartLimit, number> = {
      sketches: this.sketches.length,
      profiles: this.profiles.length,
      features: this.features.length,
      planes: this.planes.length,
      polygonCorners: this.mostCorners,
      loopEdges: loops.reduce((most, l) => Math.max(most, l.edges.length), 0),
    };
    const limits = (Object.keys(PART_LIMITS) as PartLimit[]).map((limit) => ({ limit, used: used[limit], cap: PART_LIMITS[limit], left: PART_LIMITS[limit] - used[limit] }));
    const tightest = limits.reduce((a, b) => (b.left / b.cap < a.left / a.cap ? b : a));
    return {
      limits,
      tightest: tightest.limit,
      summary: `${limits.map((l) => `${PART_LIMIT_WORDS[l.limit]} ${l.used} of ${l.cap}`).join(", ")}; least room: ${PART_LIMIT_WORDS[tightest.limit]} (${tightest.left} left).`,
    };
  }

  /** `build` plus the kernel's connector placement warnings (a part that has them still saves) and the part's headroom. */
  check(): { readonly definition: PartTypeDefinition; readonly warnings: readonly string[]; readonly headroom: PartHeadroom } {
    const raw = this.draft();
    const parsed = partTypeDefinitionSchema.safeParse(raw);
    if (!parsed.success) throw new PartBuildError(`${this.name} ${this.start.type}: ${formatPartZodIssues(raw, parsed.error.issues)}.`);
    const clash = parsed.data.model && sizeNameCollision(parsed.data.model.types);
    if (clash) throw new PartBuildError(clash);
    const issue = partTypeIssues(parsed.data)[0] ?? partConnectorServiceProblems(parsed.data)[0];
    if (issue) throw new PartBuildError(`${this.name} ${this.start.type}: ${issue.message}`);
    return { definition: parsed.data, warnings: partConnectorWarnings(parsed.data), headroom: this.headroom() };
  }

  /** The definition as built so far, unchecked (what `check` hands the kernel). */
  draft(): PartTypeDefinition {
    return this.draftWith(this.connectors);
  }

  private readonly draftWith = (connectors: readonly PartConnector[]): PartTypeDefinition => {
    const model: PartModel2 = {
      schema: 2,
      id: slug(this.name),
      referencePlanes: [...this.planes],
      sketches: this.sketches.map((s) => ({ id: s.id, name: s.name, plane: s.plane, points: [...s.points], entities: [...s.entities], constraints: [...s.constraints] })),
      profiles: [...this.profiles],
      features: [...this.features],
      symbols: [...this.symbols],
      planDisplay: this.start.planDisplay ?? (this.symbols.some((s) => s.view === "plan") || this.planSymbols.length > 0 ? "symbol" : "model"),
      types: this.start.sizes?.map(row => ({ ...row, values: { ...row.values } })) ?? [],
    };
    const assembly = this.start.assembly;
    return partDefinition(this.name, {
      ...(assembly?.sections ? { sections: assembly.sections } : {}),
      ...(assembly?.sectionLinks ? { sectionLinks: assembly.sectionLinks } : {}),
      ...(assembly?.schematic ? { schematic: assembly.schematic } : {}),
      ...(assembly?.curves || this.tableCurves ? { curves: { ...assembly?.curves, ...this.tableCurves } } : {}),
      ...(assembly?.scheduleKey !== undefined ? { scheduleKey: assembly.scheduleKey } : {}),
      ...(this.start.visualAsset ? { visualAsset: this.start.visualAsset } : {}),
      typeName: this.start.type,
      ...(this.start.typeMark !== undefined ? { typeMark: this.start.typeMark } : {}),
      category: this.start.category,
      ...(this.start.description ? { description: this.start.description } : {}),
      ...(this.start.hosting ? { hosting: this.start.hosting } : {}),
      typeParams: this.typeParams,
      typeValues: this.typeValues,
      instanceParams: [...this.instanceParams],
      connectors: this.terminal ? connectors.map((c) => (c.domain === "duct" && c.flow === undefined && !c.openAsDesigned ? { ...c, flow: { param: TERMINAL_AIRFLOW } } : c)) : [...connectors],
      geometry: [],
      symbol: [...this.planSymbols],
      tagFields: [...(this.start.tagFields ?? (this.terminal ? ["mark", TERMINAL_AIRFLOW] : ["mark", "type_name"]))],
      source: { kind: "script" },
      ...(this.features.length > 0 || this.motion ? { model: this.motion ? { ...model, ...this.motion, schema: 3 } : model } : {}),
      ...(this.clearances.length > 0 ? { clearances: [...this.clearances] } : {}),
      ...(this.positions.length > 0 ? { positions: [...this.positions] } : {}),
      ...(this.datumFrames.length > 0 ? { datumFrames: [...this.datumFrames] } : {}),
    });
  };
}

interface ZodLikeIssue {
  readonly code?: string;
  readonly path: readonly PropertyKey[];
  readonly message: string;
  readonly errors?: readonly (readonly ZodLikeIssue[])[];
}

function valueAtPath(root: unknown, path: readonly PropertyKey[]): { readonly found: boolean; readonly value: unknown } {
  let cur: unknown = root;
  for (const seg of path) {
    if (cur === null || cur === undefined || typeof cur !== "object") return { found: false, value: undefined };
    if (Array.isArray(cur) && typeof seg === "number") {
      if (seg < 0 || seg >= cur.length) return { found: false, value: undefined };
      cur = cur[seg];
    } else if (typeof seg === "string" || typeof seg === "number") {
      const rec = cur as Record<string, unknown>;
      const key = String(seg);
      if (!(key in rec)) return { found: false, value: undefined };
      cur = rec[key];
    } else {
      return { found: false, value: undefined };
    }
  }
  return { found: true, value: cur };
}

function formatScalarGot(val: unknown): string | null {
  if (val === undefined) return "undefined";
  if (val === null) return "null";
  if (typeof val === "string") return JSON.stringify(val.length > 40 ? `${val.slice(0, 37)}...` : val);
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  return null;
}

function expandZodIssue(raw: PartTypeDefinition, issue: ZodLikeIssue): readonly { readonly path: readonly PropertyKey[]; readonly message: string }[] {
  // PartBuilder emits schema 2; parse directly against partModelSchema2 so nested paths replace bare "model Invalid input".
  if (issue.path.length === 1 && issue.path[0] === "model" && raw.model && "schema" in raw.model && raw.model.schema === 2) {
    const v2 = partModelSchema2.safeParse(raw.model);
    if (!v2.success && v2.error.issues.length > 0) {
      return v2.error.issues.flatMap((nested) =>
        expandZodIssue(raw, {
          code: nested.code,
          path: ["model", ...nested.path],
          message: nested.message,
          ...("errors" in nested && Array.isArray(nested.errors) ? { errors: nested.errors as readonly (readonly ZodLikeIssue[])[] } : {}),
        }),
      );
    }
  }
  if (issue.code === "invalid_union" && Array.isArray(issue.errors) && issue.errors.length > 0) {
    const nonEmpty: readonly (readonly ZodLikeIssue[])[] = issue.errors.filter((branch: readonly ZodLikeIssue[]) => branch.length > 0);
    if (nonEmpty.length > 0) {
      const best = nonEmpty.reduce((a: readonly ZodLikeIssue[], b: readonly ZodLikeIssue[]) => {
        const maxA = Math.max(...a.map((x: ZodLikeIssue) => x.path.length));
        const maxB = Math.max(...b.map((x: ZodLikeIssue) => x.path.length));
        if (maxB !== maxA) return maxB > maxA ? b : a;
        return b.length < a.length ? b : a;
      });
      if (best.some((x: ZodLikeIssue) => x.path.length > 0)) {
        return best.map((nested: ZodLikeIssue) => ({
          path: [...issue.path, ...nested.path],
          message: nested.message,
        }));
      }
      return [{ path: issue.path, message: best[0]?.message ?? issue.message }];
    }
  }
  return [{ path: issue.path, message: issue.message }];
}

function formatPartZodIssues(raw: PartTypeDefinition, issues: readonly ZodLikeIssue[]): string {
  const expanded = issues.flatMap((i) => expandZodIssue(raw, i));
  return expanded
    .slice(0, 3)
    .map((i) => {
      const pathStr = i.path.map(String).join(".") || "(top)";
      const lookup = valueAtPath(raw, i.path);
      const got = lookup.found ? formatScalarGot(lookup.value) : null;
      return got !== null ? `${pathStr} (got ${got}): ${i.message}` : `${pathStr}: ${i.message}`;
    })
    .join("; ");
}

function fixedPoint(frame: ReturnType<typeof planeFrame>, u: number, v: number): [number, number, number] {
  return [frame.origin[0] + frame.uAxis[0] * u + frame.vAxis[0] * v, frame.origin[1] + frame.uAxis[1] * u + frame.vAxis[1] * v, frame.origin[2] + frame.uAxis[2] * u + frame.vAxis[2] * v];
}

export interface PartTypeReloadSpec {
  readonly typeId: string;
  readonly partId: string;
  readonly replacement: PartTypeDefinition;
}


export interface RegisteredSystemKind {
  /** Exact systemKind id to pass on connectors and routes (e.g. `"supply_air"`, `"domestic_cold_water"`, `"compressed_air"`, `"other"`). */
  readonly id: string;
  readonly label: string;
  /** Connector domain this service carries on (`"duct"`, `"pipe"`, `"electrical"`, …). */
  readonly domain: string;
  readonly discipline: string;
  /** Default repeating inline schematic code along single-line runs (e.g. `"CW"`, `"CA"`, `"VAC"`), or null. */
  readonly lineCode: string | null;
}

const UNIT_AIR_PATH_OPTIONS = knownOptionKeys<UnitAirPathSpec>({ fan: true, economizer: true, economizerHighLimitF: true, economizerHighLimitBtuLb: true, damperActuators: true, relief: true, filterMerv: true, coolingStages: true, reheat: true, heat: true, smokeDetectors: true, connectors: true });

export const parts = {
  previewParameterDefinitions,
  /**
   * A packaged unit's air path for `parts.part(name, { …, assembly })`: outdoor
   * air hood and damper, return air, relief, economizer mixing box, filter, DX
   * coil, reheat coil, electric or gas heat, fan and duct smoke detectors, in
   * the order the air meets them. An `hvac_system_schematic` draws the unit's
   * cutaway from it, with the air states kept by `mechanical.selectUnit`
   * (`saveToUnit`). List only what the submitted unit has.
   */
  unitAirPath(spec: UnitAirPathSpec): UnitAirPath {
    assertKnownOptions(spec, UNIT_AIR_PATH_OPTIONS, "parts.unitAirPath");
    return unitAirPath(spec);
  },
  /**
   * The exact registered `systemKind` IDs the active model/pack set accepts on
   * connectors and routes (`"supply_air"`, `"domestic_cold_water"`,
   * `"compressed_air"`, `"vacuum"`, `"process_water"`, `"other"`, …),
   * including "mechanical.transfer_air" for room-to-room ducts,
   * optionally filtered by connector domain (`"duct"`, `"pipe"`, `"electrical"`).
   */
  systemKinds(domain?: string): readonly RegisteredSystemKind[] {
    const reg = activeServiceRegistry();
    const codes = new Map<string, string>();
    for (const row of activePackSet().items(SERVICE_LINE_CODE_POINT)) {
      if (row.lineCode.length > 0 && !codes.has(row.serviceId)) codes.set(row.serviceId, row.lineCode);
    }
    const want = domain?.trim().toLowerCase();
    if (reg.rows.length <= BUILTIN_SERVICES.length) {
      return BUILTIN_SYSTEM_KIND_IDS.map((id) => ({
        id,
        label: rawServiceLabel(id),
        domain: "pipe",
        discipline: "mechanical",
        lineCode: codes.get(id) ?? null,
      }));
    }
    return reg.systemKindIds
      .map((id) => reg.byId.get(id))
      .filter((row): row is NonNullable<typeof row> => Boolean(row))
      .filter((row) => !want || row.connector.toLowerCase() === want || row.id === "other")
      .map((row) => ({
        id: row.id,
        label: row.label,
        domain: row.connector,
        discipline: row.discipline,
        lineCode: codes.get(row.id) ?? (row.lineCode && row.lineCode.length > 0 ? row.lineCode : null),
      }));
  },
  /** Inspect one selected instance before an existing save_part_types replacement. Never stages it. */
  previewTypeReload(ctx: ScriptContext, spec: PartTypeReloadSpec): PartReloadImpact {
    return onWorking(ctx, "parts.previewTypeReload", (model) => {
      const replacement = partTypeDefinitionSchema.safeParse(spec.replacement);
      if (!replacement.success) return { scope: "selected_instance", status: "not_checked", modelId: model.modelId, revision: model.revision,
        typeId: spec.typeId, partId: spec.partId, reason: "The replacement does not read as a native part definition." };
      return previewPartReloadImpact(model, spec.typeId, spec.partId, replacement.data);
    });
  },
  /** Search the starter library across disciplines, keeping literal matches ahead of the word fallback. */
  starterTypes(ctx: ScriptContext, words?: string): readonly LibraryEntry[] {
    const key = words?.trim().toLowerCase();
    return onWorking(ctx, "parts.starterTypes", () => {
      const entries = builtinPartTypes();
      if (!key) return entries.slice();
      const label = ({ id, definition: d }: LibraryEntry) => `${id} ${d.familyName} ${d.typeName} ${d.category}`.toLowerCase();
      const literal = entries.filter((entry) => label(entry).includes(key));
      // A missing catalog id must not silently select a different version.
      if (literal.length || /[:@]/.test(key)) return literal;
      const wordsIn = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
      const terms = wordsIn(key).map((word) => [word, word.length > 3 ? word.replace(/(ch|sh|ss|x|z)es$|s$/, "$1") : word] as const);
      if (!terms.length) return [];
      return entries.filter((entry) => {
        const { hosting, typeValues } = entry.definition;
        const text = Object.values(typeValues).filter((v) => typeof v === "string").join(" ");
        const tokens = new Set(wordsIn(`${label(entry)} ${hosting ?? ""} ${text}`));
        return terms.every(([word, singular]) => tokens.has(word) || tokens.has(singular));
      });
    });
  },
  /**
   * Upgrade stale built-in `part_type` definitions pinned in an existing model to
   * the current library symbols and missing wall hosting (`mode: "symbols"`, default) or full definitions
   * (`mode: "full"`), as one atomic edit. Returns the refreshed types.
   */
  refreshBuiltins(ctx: ScriptContext, opts: RefreshBuiltinPartTypesOptions = {}): RefreshBuiltinPartTypesResult["updated"] {
    const res = onWorking(ctx, "parts.refreshBuiltins", (model) => refreshBuiltinPartTypes(model, opts));
    if (res.command) ctx.edit(res.command);
    return res.updated;
  },
  /**
   * Replaces the 2D plan symbol (`definition.symbol`) on an existing `part_type` in the model
   * (resolved by part-type id, family/type name, or a placed part's id/mark).
   * Preserves all 3D geometry, connectors, parameters, and placed instances, and automatically
   * updates every floor plan AND every Live Legend on every sheet.
   *
   * Three symbol-sizing modes (matching Revit/ArchiCAD conventions):
   * - True-to-scale (`units: "model"`, no `minPaperMm`): large equipment / 2×4 fixtures drawn 1:1.
   * - Annotative (`units: "paper"`): receptacles, switches, small devices plotted at constant paper mm.
   * - Hybrid floor (`units: "model"` + `minPaperMm`): mid-sized meters/valves plotted 1:1 at 1/4" and
   *   uniformly floored (geometry + embedded text together) at 1/8" or smaller scales.
   */
  setPlanSymbol(
    ctx: ScriptContext,
    partTypeRef: string,
    primitives: readonly PlanSymbolPrimitive[],
    opts: { readonly planDisplay?: "symbol" | "model" | "both" } = {},
  ): { readonly typeId: string } {
    const normalized = primitives.map(normalizePlanSymbolPrimitive);
    const resolved = onWorking(ctx, "parts.setPlanSymbol", (model) => {
      const low = partTypeRef.trim().toLowerCase();
      const types = Object.values(model.elements).filter(
        (e): e is Extract<typeof e, { kind: "part_type" }> => e.kind === "part_type",
      );
      let pt =
        types.find((t) => t.id === partTypeRef) ??
        types.find((t) => t.id.toLowerCase() === low) ??
        types.find((t) => `${t.definition.familyName} ${t.definition.typeName}`.trim().toLowerCase() === low) ??
        types.find((t) => t.definition.familyName.trim().toLowerCase() === low);
      if (!pt) {
        const placed = Object.values(model.elements).find(
          (e): e is Extract<typeof e, { kind: "part" }> =>
            e.kind === "part" && (e.id === partTypeRef || e.mark.trim().toLowerCase() === low),
        );
        if (placed) {
          const fromPlaced = model.elements[placed.typeId];
          if (fromPlaced?.kind === "part_type") pt = fromPlaced;
        }
      }
      if (!pt) throw new Error(`Part type "${partTypeRef}" was not found in the model.`);
      const nextDef: PartTypeDefinition = {
        ...pt.definition,
        symbol: normalized,
        ...(opts.planDisplay && pt.definition.model
          ? { model: { ...pt.definition.model, planDisplay: opts.planDisplay } }
          : {}),
      };
      return { typeId: pt.id, definition: nextDef };
    });
    ctx.edit({
      type: "save_part_types",
      label: `Update plan symbol on ${resolved.typeId}`,
      types: [{ typeId: resolved.typeId, definition: resolved.definition }],
    });
    return { typeId: resolved.typeId };
  },
  /**
   * Mark one connector on a placed part as intentionally open (`"open_as_designed"`, `"capped"`, `"future"`),
   * or pass `null` to clear an instance disposition so open-end checks inspect it again.
   */
  setConnectorDisposition(
    ctx: ScriptContext,
    partId: string,
    connectorId: string,
    disposition: ConnectorDisposition | null,
  ): void {
    onWorkingIfAny(ctx, (model) => {
      // A run end ("<segmentId>:end") or a run segment/fitting has no connector dispositions: say so
      // instead of writing a value no check reads.
      const colon = partId.lastIndexOf(":");
      const baseId = colon > 0 ? partId.slice(0, colon) : partId;
      const el = model.elements[partId] ?? model.elements[baseId];
      const isRun = el?.kind === "run_segment" || el?.kind === "run_fitting" || (!model.elements[partId] && /:(start|end|in|out|branch|\d+)$/i.test(partId));
      if (isRun) {
        throw new ScriptRunError(
          `parts.setConnectorDisposition: "${partId}" is a duct/pipe run${colon > 0 ? " end" : ""}, not a placed part. Run ends take no disposition: connect the end, cap it with routes.capEnd(ctx, { at: routes.atRunEnd(segmentId, end) }), or trim/extend it with routes.trimExtend. checks.openEnds lists them.`,
        );
      }
      if (el && el.kind !== "part") {
        throw new ScriptRunError(`parts.setConnectorDisposition: "${partId}" is a ${el.kind}, not a placed part. Only part connectors take a disposition.`);
      }
    });
    ctx.edit({
      type: "set_parameters",
      id: partId,
      scope: "instance",
      connectorDispositions: { [connectorId]: disposition },
    });
  },
  /**
   * One connector of a placed part in model terms: its centre (`x`, `y`, and `z` above the part's level, plus
   * `elevation` above project zero), the unit `direction` it faces with its plan `headingDeg`, its size, domain and
   * system, what it is joined to, and the part's placement. The kernel's own read (the one `route_run` uses), so
   * the part's rotation, mount and values are applied. `ahead(distance, left?)` gives a plan point out along the
   * facing, for route points square to a turned part.
   */
  connectorAt: partConnectorAt,
  /** Where a placed part stands: insertion point, `base` height above its level, level elevation and rotation. */
  placement: partPlacement,
  /** Start one size of a part: `parts.part("Plenum", { type: "24x12", category: "duct_accessory" })`. */
  part: (name: string, start: PartStart): PartBuilder => new PartBuilder(name, start),
  /** A rectangle (width along the view's first axis, height along its second), centred unless `center` moves it; corners filleted or chamfered. */
  rect: rectProfile,
  /** A circle of a diameter, centred unless `center` moves it. */
  circle: circleProfile,
  /**
   * One solid of a simple part type pushed from one point to another, with its section across the push: a level or
   * sloped rail, a raked baluster, a post (`parts.pieceAlong({ x, y, z }, { x, y, z }, [[u, v], …])`). Put several in
   * one part type's `geometry` for a railing of posts, rails and balusters.
   */
  pieceAlong,
  /** Any closed polygon of fixed corners, wound either way; corners filleted or chamfered. */
  polygon: polygonProfile,
  faces: FACES,
  views: VIEWS,
};
