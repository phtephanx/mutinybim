import {
  DEFAULT_SETTINGS,
  IFC_IMPORT_RULE_POINT,
  activeClassRegistry,
  asElementId,
  asRevision,
  elementLevel,
  hostLineOf,
  landImport,
  listDisciplines,
  OPENING_VOID_ROW,
  openingCutOf,
  openingFillOffsetMm,
  planIfcImport,
  wallBaseAtMm,
  withUpgradePolicy,
  type ModelState,
} from "@permitzip/bim-kernel";
import { activePackSet, withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { isIfcGuid } from "./guid";
import { readIfcSource, schemaEntity } from "./import";
import { specificEntityOf } from "./import/legacy-entities";
import { isInstantiableEntity } from "./schema-ifc4x3";
import { readStep, type ReadEntity, type StepFile, type StepToken } from "./read";

/**
 * Import score: a sibling of the export score (`export-score.ts`). It reads an
 * IFC file, plans its import with the active packs, lands the plan with
 * `landImport` (the model's own rules refuse some records there), and reports
 * for every object in the file what became of it:
 *
 * - whether the file gives it a shape, and whether a geometry engine can draw it;
 * - whether it is a native object after landing, redrawn as one of our own
 *   types (doors, windows, stairs, rooms), or left on the linked model and why;
 * - for native objects, how far their 3D body is from the original (mm) and how
 *   their volume differs (%), against limits of 10 mm and 2 %;
 * - for doors and windows, whether the hole we cut matches the opening the file's
 *   door fills (its place in plan, its bottom, width and height), our size the
 *   stated one, and our 3D body our hole; when the file states neither a size nor
 *   an opening, their body against the original's (`judgeDoor`). A file's body
 *   that differs from the hole by frame trim or a fitting gap is counted on its
 *   own; a stated size nothing in the file confirms is counted as not compared;
 * - objects the import report never mentions.
 *
 * The score itself is pure TypeScript, like the export score. Shapes come in
 * through `IfcImportShapes`, a port the caller fills: the original's mesh from
 * a geometry engine (web-ifc in `mutiny score import`) and what the app draws
 * for each record. Without it, the shape columns say "not measured".
 *
 * Counts serve as a ratchet (`compareIfcImportScores`) and every row names its
 * GlobalId, STEP id and record, so the score is also a worklist.
 */

export const IFC_IMPORT_SCORE_FORMAT = "mutinybim-ifc-import-score/1";

/** How far a native body may be from the original before it counts as off. */
export const IFC_IMPORT_SCORE_LIMITS = {
  offMm: 10,
  volumePct: 2,
  /**
   * How far a file's door or window body may reach past the hole it fills on any side and still be its frame trim
   * or a fitting gap, mm. A casing is 50 to 100 mm wide on each jamb and over the head; a fitting gap is 10 to 30 mm.
   * Further, the body is somewhere else or another size, and the door or window is off.
   */
  trimMm: 100,
} as const;

/** An axis-aligned box and volume, in the model frame: millimetres, Z up. */
export interface IfcShapeMeasure {
  readonly minMm: readonly [number, number, number];
  readonly maxMm: readonly [number, number, number];
  /** Enclosed volume, m³. Meaningful only when `closed`. */
  readonly volumeM3: number;
  /** Every piece is a closed mesh with its faces turned the same way, so `volumeM3` can be trusted. */
  readonly closed: boolean;
  readonly triangles: number;
  /** A native body set at an angle that is not a multiple of 90° in plan: its box width mixes width and depth. */
  readonly angled?: boolean;
  /**
   * A native door or window uses its host wall. A source body uses its own axes.
   * Other native bodies use the shared direction their pieces
   * face (their own length). `along` is that unit direction, with the body's extent along it and across it, mm.
   * Lets a door or window in a wall running any way be judged along the wall. Absent when the pieces disagree.
   */
  readonly plan?: { readonly along: readonly [number, number]; readonly alongMm: readonly [number, number]; readonly acrossMm: readonly [number, number] };
}

/** The geometry port: what an engine reads from the original, and what the app draws for a record. */
export interface IfcImportShapes {
  /**
   * Each product's own mesh, by GlobalId, as the engine draws it. An absent id is an object the engine could not draw.
   * Openings (IfcOpeningElement) may be included, with `plan` in their own frame, so the hole a door or window fills
   * can be compared with ours; without them a door or window is judged on its stated size and its body's place.
   */
  readonly original: ReadonlyMap<string, IfcShapeMeasure>;
  /** What the app draws for each landed record, by element id. An absent id has no 3D body. */
  native(model: ModelState): ReadonlyMap<string, IfcShapeMeasure>;
  /** A short name for the engine, kept in the score ("web-ifc 0.0.81"). */
  readonly engine: string;
}

export type IfcImportOutcome = "native" | "redrawn" | "linked" | "not_mentioned";

/**
 * How a converted object's body compares with the original's.
 * within: inside both limits. not_checked: inside the size limit, but one of
 * the two meshes is not closed, so its volume can't be measured and the shape
 * is not checked (an open mesh can fill a small part of its box): never counted
 * as right. off: outside a
 * limit. no_body: the record has no 3D body. not_measured: no engine, or the
 * engine drew nothing for the original.
 */
export type IfcImportFit = "within" | "not_checked" | "off" | "no_body" | "not_measured";

export interface IfcImportScoreObject {
  readonly stepId: number;
  readonly globalId: string;
  readonly entity: string;
  readonly name: string | null;
  /** The file gives it a shape: its own representation, or its type's. */
  readonly hasShape: boolean;
  /** The engine drew triangles for it. Null when no engine ran. */
  readonly drawable: boolean | null;
  readonly outcome: IfcImportOutcome;
  /** The landed record it became (native and redrawn). */
  readonly elementId?: string;
  /** How many objects of the file share that record (a stair and its flights). */
  readonly sharedBy?: number;
  /** Linked: why, in the importer's words. */
  readonly reason?: string;
  readonly fit?: IfcImportFit;
  /**
   * Native: largest gap between the two boxes' faces, mm (size and position).
   * Redrawn: how far it is moved, mm: the plan centre and the bottom. Doors and windows: along the wall
   * (the host wall's direction, also in an angled wall), the bottom, and how far the original's centre lies
   * outside our body's depth in the wall.
   */
  readonly offMm?: number;
  /**
   * Doors and windows: how far the body's centre is from the original's across the wall, mm.
   * Reported, not judged by itself: our body fills the wall's thickness, the file's often only its frame.
   * Null when the body's pieces face different ways at an angle; the row is then not checked along the wall.
   */
  readonly depthMm?: number | null;
  /** Redrawn: difference in plan width and in height, mm. Width is null when the available axes cannot separate it from depth. */
  readonly widthMm?: number | null;
  readonly heightMm?: number;
  /** Native: volume difference, % of the original. Null when it can't be compared. */
  readonly volumePct?: number | null;
  /**
   * Doors and windows: what `fit` judges. stated: what we store against the file's overall width and height,
   * and the hole we cut against the opening it fills, when the file states either (the body's place is used
   * when it states no opening). body: the file states neither, so the bodies are compared as above.
   * `offMm`, `widthMm`, `heightMm` and `depthMm` always compare the bodies.
   */
  readonly judgedBy?: "stated" | "body";
  /** Doors and windows: our width and height against the file's OverallWidth and OverallHeight, mm. Null when the file doesn't state it. */
  readonly statedWidthMm?: number | null;
  readonly statedHeightMm?: number | null;
  /**
   * Doors and windows that fill an opening the engine drew: the hole we cut against it, mm. Place: the larger of
   * the distance between the centres along the wall, how far the opening falls short of going through our wall's
   * whole thickness (files often cut deeper than the wall, on one side), and the bottom. Width is null when neither
   * the opening's own frame nor the wall is square to the plan.
   */
  readonly openingOffMm?: number;
  readonly openingWidthMm?: number | null;
  readonly openingHeightMm?: number;
  /**
   * Judged by what the file states: the file's body is more than `offMm` from our hole but within `trimMm` on every
   * side and inside our wall (frame trim outside the opening, a frame a little smaller than it). Counted in
   * `redrawnBodyDiffers`. This alone doesn't make it off; it can be off for another reason.
   */
  readonly bodyDiffers?: boolean;
  /** Judged by what the file states: how far our own 3D body is from our own hole, mm. Over `offMm` it is off: that is our drawing, not the file. */
  readonly ownBodyOffMm?: number;
  /** Judged by what the file states: the file's body reaches more than `trimMm` past our hole, or its centre lies outside our wall: off. */
  readonly bodyBeyondTrim?: boolean;
  /**
   * Judged by what the file states: a width or height the file states that no shape in the file confirms (no opening
   * drawn, and a body that differs from it by trim): the stated value is what we stored, so nothing was compared.
   * Not checked, neither within nor off; counted in `redrawnSizeNotCompared`.
   */
  readonly sizeNotCompared?: boolean;
}

export interface IfcImportScoreCounts {
  /** Objects in the file: products that are things (no spatial structure, zones, openings, ports, grids or analysis members). */
  readonly objects: number;
  readonly withShape: number;
  /** Null when no engine ran. */
  readonly drawable: number | null;
  readonly native: number;
  readonly redrawn: number;
  readonly linked: number;
  readonly notMentioned: number;
  /** Native objects, by fit. */
  readonly within: number;
  readonly notChecked: number;
  readonly off: number;
  readonly noBody: number;
  readonly notMeasured: number;
  /** Redrawn objects, by fit (position, width and height only). */
  readonly redrawnWithin: number;
  readonly redrawnOff: number;
  /** Doors and windows at an angle whose position along the wall can't be measured. */
  readonly redrawnNotChecked: number;
  readonly redrawnNoBody: number;
  readonly redrawnNotMeasured: number;
  /** Doors and windows whose body in the file differs from our hole by trim or a fitting gap (`bodyDiffers`). Describes the file; not compared. */
  readonly redrawnBodyDiffers: number;
  /** Doors and windows whose stated size no shape in the file confirms (`sizeNotCompared`); also in `redrawnNotChecked`. Not compared. */
  readonly redrawnSizeNotCompared: number;
}

export interface IfcImportScore {
  readonly format: typeof IFC_IMPORT_SCORE_FORMAT;
  readonly file: { readonly name: string; readonly digest?: string; readonly schema: string };
  readonly limits: typeof IFC_IMPORT_SCORE_LIMITS;
  /** The engine that measured shapes, or null. */
  readonly engine: string | null;
  readonly counts: IfcImportScoreCounts;
  /** Linked objects by reason, most first. */
  readonly linkedReasons: readonly { readonly reason: string; readonly count: number }[];
  readonly objects: readonly IfcImportScoreObject[];
  /** Things to look at in the score itself: products the reader read that are not objects here, ids used twice, reasons it could not place. */
  readonly notes: readonly string[];
  readonly importSummary: string;
}

export interface ScoreIfcImportOptions {
  /** The file's name, for the report. */
  readonly fileName: string;
  /** A digest of the file's bytes ("sha384:<hex>"), so two runs can be checked to read the same file. */
  readonly digest?: string;
  readonly shapes?: IfcImportShapes;
  /** Disciplines to import as; default: every registered discipline. */
  readonly disciplines?: readonly string[];
  /** The model to import into; default: a new model with one level, Level 1 at 0. */
  readonly host?: ModelState;
}

/** Products that are not objects of their own: spatial structure, zones, voids, ports, grids, positioning and analysis items. */
const NOT_OBJECTS = /^IFC(PROJECT|SITE|BUILDING|BUILDINGSTOREY|SPATIALZONE|EXTERNALSPATIALELEMENT|FACILITY|FACILITYPART\w*|BRIDGE|BRIDGEPART|ROAD|ROADPART|RAILWAY|RAILWAYPART|MARINEFACILITY|MARINEPART|TUNNEL|TUNNELPART|OPENINGELEMENT|OPENINGSTANDARDCASE|VOIDINGFEATURE|EARTHWORKSCUT|VIRTUALELEMENT|DISTRIBUTIONPORT|PORT|GRID|GRIDAXIS|ALIGNMENT\w*|REFERENT|LINEARPOSITIONINGELEMENT|POSITIONINGELEMENT|STRUCTURAL\w+)$/;
const PLACEMENTS = new Set(["IFCLOCALPLACEMENT", "IFCGRIDPLACEMENT", "IFCLINEARPLACEMENT"]);
/** Objects we redraw as our own type rather than keep their shape: compared on position, width and height. */
const REDRAWN = new Set(["IfcDoor", "IfcWindow", "IfcStair", "IfcStairFlight", "IfcSpace"]);
/** Redrawn objects placed along a wall: their position is judged along it, not across it. */
const IN_WALL = new Set(["IfcDoor", "IfcWindow"]);

function str(t: StepToken | undefined): string | null {
  if (!t) return null;
  if (t.kind === "string") return t.value;
  if (t.kind === "typed") return str(t.value);
  return null;
}

function refIds(t: StepToken | undefined): number[] {
  if (!t) return [];
  if (t.kind === "ref") return [t.id];
  if (t.kind === "list") return t.items.flatMap((i) => (i.kind === "ref" ? [i.id] : []));
  return [];
}

interface FileObject {
  readonly e: ReadEntity;
  readonly globalId: string;
  readonly entity: string;
  /** The entity the importer reads it as (an IFC2X3 IfcFlowSegment typed IfcPipeSegmentType is an IfcPipeSegment). */
  readonly readAs: string;
  readonly name: string | null;
  readonly hasShape: boolean;
}

/**
 * Every object in the file, read from the STEP text and not from the importer,
 * so the score can find objects the import never mentions. An object is an
 * entity with a valid GlobalId first and a placement (or one of the element
 * entities, placed or not), and is not spatial structure or a non-thing.
 */
function fileObjects(step: StepFile): { readonly objects: readonly FileObject[]; readonly children: ReadonlyMap<string, readonly string[]> } {
  const typeOf = new Map<number, ReadEntity>();
  for (const e of step.entities.values()) {
    if (e.type !== "IFCRELDEFINESBYTYPE") continue;
    const t = step.entities.get(refIds(e.args[5])[0] ?? -1);
    if (t) for (const o of refIds(e.args[4])) typeOf.set(o, t);
  }
  const objects: FileObject[] = [];
  for (const e of step.entities.values()) {
    const globalId = str(e.args[0]);
    if (!isIfcGuid(globalId)) continue;
    if (NOT_OBJECTS.test(e.type) || e.type.startsWith("IFCREL") || e.type.endsWith("TYPE")) continue;
    const written = schemaEntity(e.type);
    const placementRef = e.args[5];
    const placed = placementRef?.kind === "ref" && PLACEMENTS.has(step.entities.get(placementRef.id)?.type ?? "");
    // Unplaced, it still counts when its entity is an element (the importer reports it unread); IFC2X3-only entities count when placed.
    const element = written === "IfcSpace" || written === "IfcAnnotation" || (!written.endsWith("Type") && isInstantiableEntity(written));
    if (!placed && !element) continue;
    const type = typeOf.get(e.id);
    const ownShape = refIds(e.args[6]).some((id) => refIds(step.entities.get(id)?.args[2]).length > 0);
    const typeShape = type !== undefined && refIds(type.args[6]).length > 0;
    objects.push({ e, globalId, entity: written, readAs: specificEntityOf(written, type?.type) ?? written, name: str(e.args[2]), hasShape: ownShape || typeShape });
  }
  const ids = new Map<number, string>(objects.map((o) => [o.e.id, o.globalId]));
  const children = new Map<string, string[]>();
  for (const e of step.entities.values()) {
    if (e.type !== "IFCRELAGGREGATES" && e.type !== "IFCRELNESTS") continue;
    const whole = ids.get(refIds(e.args[4])[0] ?? -1);
    if (!whole) continue;
    for (const c of refIds(e.args[5])) {
      const part = ids.get(c);
      if (part && part !== whole) children.set(whole, [...(children.get(whole) ?? []), part]);
    }
  }
  return { objects, children };
}

/** The box around several measures, with their volumes added. Null when none. */
function union(measures: readonly IfcShapeMeasure[]): IfcShapeMeasure | null {
  if (measures.length === 0) return null;
  // A lone source keeps its own frame. Combining unrelated frames can only give a model-axis box.
  if (measures.length === 1) return measures[0]!;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let volumeM3 = 0;
  let triangles = 0;
  let closed = true;
  let angled = false;
  for (const m of measures) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, m.minMm[i]!);
      max[i] = Math.max(max[i]!, m.maxMm[i]!);
    }
    volumeM3 += m.volumeM3;
    triangles += m.triangles;
    closed &&= m.closed;
    angled ||= m.angled === true;
  }
  return { minMm: min, maxMm: max, volumeM3, triangles, closed, ...(angled ? { angled } : {}) };
}

/** Largest gap between matching faces of two boxes, mm. */
function boxGapMm(a: IfcShapeMeasure, b: IfcShapeMeasure): number {
  let gap = 0;
  for (let i = 0; i < 3; i++) gap = Math.max(gap, Math.abs(a.minMm[i]! - b.minMm[i]!), Math.abs(a.maxMm[i]! - b.maxMm[i]!));
  return gap;
}

/** The plan frame of an axis-aligned box: along its longer side. */
function axisFrame(m: IfcShapeMeasure): NonNullable<IfcShapeMeasure["plan"]> {
  const x = m.maxMm[0] - m.minMm[0] >= m.maxMm[1] - m.minMm[1];
  return x
    ? { along: [1, 0], alongMm: [m.minMm[0], m.maxMm[0]], acrossMm: [m.minMm[1], m.maxMm[1]] }
    : { along: [0, 1], alongMm: [m.minMm[1], m.maxMm[1]], acrossMm: [-m.maxMm[0], -m.minMm[0]] };
}

/** Rounded as printed. A value is judged after rounding, so what reads as 10 mm is never off. */
const round = (n: number, places = 1): number => {
  const k = 10 ** places;
  return Math.round(n * k) / k;
};

/** Defaults to every registered discipline, as the export score does. */
function defaultDisciplines(): readonly string[] {
  return listDisciplines().map((d) => d.id);
}

/** A new model, as the app makes one: one level, Level 1 at 0, which a file with no storey of its own lands on. */
function newModel(): ModelState {
  const level = { id: asElementId("L1"), kind: "level" as const, version: 1, authoredRev: {}, name: "Level 1", elevationMm: 0 };
  return { modelId: "import-score", revision: asRevision(1), elements: { [level.id]: level }, connections: [], settings: DEFAULT_SETTINGS };
}

/**
 * Ours, for a door or window that became an opening record in a wall we can read, and what the file states for it.
 * Plan positions are taken relative to `centre`, the centre of our hole, so two points far from the origin are
 * compared as their difference, not as two large numbers projected on slightly different axes.
 */
interface DoorHole {
  readonly centre: readonly [number, number];
  /** The host wall's unit direction in plan. */
  readonly u: readonly [number, number];
  /** Our hole along the wall, relative to its centre, and its bottom and top. */
  readonly along: readonly [number, number];
  readonly z: readonly [number, number];
  /**
   * The bottom of our door or window itself: the hole can reach below it (`OPENING_CUT_KEYS`, the floor's build-up
   * running through a doorway), where our body leaves it open.
   */
  readonly bottom: number;
  /**
   * Our door or window itself, without the hole's reach past it: along the wall relative to `centre`, and its bottom
   * and top. What the file's body is compared with (the file draws the leaf or frame, not the hole).
   */
  readonly door: { readonly along: readonly [number, number]; readonly z: readonly [number, number] };
  readonly wallMm: number;
  readonly fillAcrossMm: number | null;
  /** Whether the file states an overall width and height. */
  readonly statesWidth: boolean;
  readonly statesHeight: boolean;
  readonly statedWidthMm: number | null;
  readonly statedHeightMm: number | null;
  /** The opening it fills, as the engine drew it; null when it fills none or none was drawn. */
  readonly opening: IfcShapeMeasure | null;
}

/** Within half a degree. */
const SQUARE = Math.sin((0.5 * Math.PI) / 180);

/**
 * For a door or window (by STEP id) that became an opening record: our hole, the file's OverallWidth and
 * OverallHeight against our width and height, and the opening it fills (IfcRelFillsElement) as the engine drew it.
 * Null when the record isn't an opening in a wall we can read.
 */
function doorHoles(
  step: StepFile,
  products: readonly { readonly sourceId: string; readonly overall?: { readonly width: number | null; readonly height: number | null } }[],
  original: ReadonlyMap<string, IfcShapeMeasure> | undefined,
  model: ModelState,
): (stepId: number, recordId: string) => DoorHole | null {
  const fills = new Map<number, number>();
  for (const e of step.entities.values()) {
    if (e.type !== "IFCRELFILLSELEMENT") continue;
    const opening = refIds(e.args[4])[0];
    const filler = refIds(e.args[5])[0];
    if (opening !== undefined && filler !== undefined) fills.set(filler, opening);
  }
  const overall = new Map(products.map((p) => [p.sourceId, p.overall]));
  return (stepId, recordId) => {
    const el = model.elements[recordId];
    if (!el || el.kind !== "opening") return null;
    const host = model.elements[el.hostId];
    const line = host ? hostLineOf(host, model.elements) : null;
    const hole = host ? OPENING_VOID_ROW.voidOf(el, host, model.elements) : null;
    if (!host || !line || !hole) return null;
    const length = Math.hypot(line.end.x - line.start.x, line.end.y - line.start.y);
    if (!(length > 0)) return null;
    const u = [(line.end.x - line.start.x) / length, (line.end.y - line.start.y) / length] as const;
    const xs = hole.profile.map((q) => q.x), ys = hole.profile.map((q) => q.y);
    const a = Math.min(...xs), b = Math.max(...xs), mid = (a + b) / 2;
    const cut = openingCutOf(el, model.elements);
    const base = (elementLevel(model.elements, host)?.elevationMm ?? 0) + wallBaseAtMm(host, el.offset);
    const guid = str(step.entities.get(stepId)?.args[0]);
    const says = guid ? overall.get(guid) : undefined;
    const statesWidth = typeof says?.width === "number" && says.width > 0;
    const statesHeight = typeof says?.height === "number" && says.height > 0;
    const openingId = fills.get(stepId);
    const openingGuid = openingId === undefined ? null : str(step.entities.get(openingId)?.args[0]);
    return {
      centre: [line.start.x + u[0] * mid, line.start.y + u[1] * mid],
      u,
      along: [a - mid, b - mid],
      z: [base + Math.min(...ys), base + Math.max(...ys)],
      bottom: base + Math.min(...ys) + cut.below,
      door: { along: [a + cut.start - mid, b - cut.end - mid], z: [base + Math.min(...ys) + cut.below, base + Math.max(...ys) - cut.above] },
      wallMm: line.widthMm,
      fillAcrossMm: openingFillOffsetMm(el),
      statesWidth,
      statesHeight,
      statedWidthMm: statesWidth ? round(Math.abs(says!.width! - el.width)) : null,
      statedHeightMm: statesHeight ? round(Math.abs(says!.height! - el.height)) : null,
      opening: (openingGuid ? original?.get(openingGuid) : undefined) ?? null,
    };
  };
}

/**
 * A measure's extent along the wall direction `u`, relative to the point `c`: from its own plan frame when that is
 * square to the wall, else from its box when the wall is square to the plan. Null when neither (only its centre is known).
 */
function alongFrom(m: IfcShapeMeasure, u: readonly [number, number], c: readonly [number, number]): readonly [number, number] | null {
  const p = m.plan;
  if (p) {
    const dot = p.along[0] * u[0] + p.along[1] * u[1];
    const cross = p.along[0] * u[1] - p.along[1] * u[0];
    // Parallel: along its own length; square: its across coordinate runs along (-y, x) of its own direction.
    if (Math.abs(cross) <= SQUARE) {
      const at = c[0] * p.along[0] + c[1] * p.along[1];
      return sorted(Math.sign(dot) * (p.alongMm[0] - at), Math.sign(dot) * (p.alongMm[1] - at));
    }
    if (Math.abs(dot) <= SQUARE) {
      const at = -c[0] * p.along[1] + c[1] * p.along[0];
      return sorted(Math.sign(cross) * (p.acrossMm[0] - at), Math.sign(cross) * (p.acrossMm[1] - at));
    }
  }
  if (Math.abs(u[0]) > SQUARE && Math.abs(u[1]) > SQUARE) return null;
  const on = [[m.minMm[0], m.minMm[1]], [m.maxMm[0], m.maxMm[1]]].map(([x, y]) => (x! - c[0]) * u[0] + (y! - c[1]) * u[1]);
  return sorted(on[0]!, on[1]!);
}

const sorted = (a: number, b: number): readonly [number, number] => (a <= b ? [a, b] : [b, a]);

/** As `alongFrom`, across the wall: along (-u.y, u.x), relative to `c`. Null when it can't be read. */
function acrossFrom(m: IfcShapeMeasure, u: readonly [number, number], c: readonly [number, number]): readonly [number, number] | null {
  const n = [-u[1], u[0]] as const;
  const p = m.plan;
  if (p) {
    const dot = p.along[0] * u[0] + p.along[1] * u[1];
    const cross = p.along[0] * u[1] - p.along[1] * u[0];
    // Parallel: its across axis (-y, x) is ±n; square: its own length is ±n.
    if (Math.abs(cross) <= SQUARE) {
      const at = -c[0] * p.along[1] + c[1] * p.along[0];
      return sorted(Math.sign(dot) * (p.acrossMm[0] - at), Math.sign(dot) * (p.acrossMm[1] - at));
    }
    if (Math.abs(dot) <= SQUARE) {
      const at = c[0] * p.along[0] + c[1] * p.along[1];
      return sorted(-Math.sign(cross) * (p.alongMm[0] - at), -Math.sign(cross) * (p.alongMm[1] - at));
    }
  }
  return alongFrom({ ...m, plan: undefined }, n, c);
}

/** The fields a door or window judged on what the file states adds to its row. */
type DoorFields = Pick<IfcImportScoreObject, "judgedBy" | "statedWidthMm" | "statedHeightMm" | "openingOffMm" | "openingWidthMm" | "openingHeightMm" | "bodyDiffers" | "ownBodyOffMm" | "bodyBeyondTrim" | "sizeNotCompared">;

/**
 * Judge a door or window on what the file states, never calling right what wasn't compared with a shape in the file:
 *
 * - our stored width and height against the stated ones (these only catch a copying slip: the importer copies them);
 * - our 3D body against our own hole (both ours: a body drawn somewhere else is our drawing bug);
 * - the hole against the opening the file's door fills, when one was drawn: the distance between their centres along
 *   the wall, how far the opening falls short of going through our wall's whole thickness, the bottom, the height,
 *   and the width when it can be read along the wall;
 * - the file's body against our door or window itself (the hole less its reach, `OPENING_CUT_KEYS`): past `trimMm`
 *   on any side, or its centre outside our wall, it is not trim or a gap, so it is off; inside that but more than
 *   `offMm` away, it is reported as `bodyDiffers`.
 *
 * A width or height no opening confirms is confirmed by the file's body when that matches within `offMm`. One the file
 * states that nothing confirms can't be told (not checked, `sizeNotCompared`); one it doesn't state is compared with
 * the body, as before. With no opening, the body's centre along the wall and its bottom give the place.
 */
function judgeDoor(h: DoorHole, a: IfcShapeMeasure, n: IfcShapeMeasure): { readonly fit: IfcImportFit; readonly fields: DoorFields } {
  const { offMm: limit, trimMm } = IFC_IMPORT_SCORE_LIMITS;
  const rel = (m: IfcShapeMeasure): readonly [number, number] => {
    const dx = (m.minMm[0] + m.maxMm[0]) / 2 - h.centre[0], dy = (m.minMm[1] + m.maxMm[1]) / 2 - h.centre[1];
    return [dx * h.u[0] + dy * h.u[1], -dx * h.u[1] + dy * h.u[0]];
  };
  const holeWidth = h.along[1] - h.along[0], holeHeight = h.z[1] - h.z[0];
  // Ours against ours: the body sits in the hole.
  const nAlong = alongFrom(n, h.u, h.centre);
  const nc = rel(n);
  const own = Math.max(
    nAlong ? Math.max(Math.abs(nAlong[0] - h.along[0]), Math.abs(nAlong[1] - h.along[1])) : Math.abs(nc[0]),
    Math.abs(n.minMm[2] - h.bottom), Math.abs(n.maxMm[2] - h.z[1]), Math.abs(nc[1] - (h.fillAcrossMm ?? 0)),
  );
  const fields: { -readonly [K in keyof DoorFields]: DoorFields[K] } = { judgedBy: "stated", statedWidthMm: h.statedWidthMm, statedHeightMm: h.statedHeightMm, ownBodyOffMm: round(own) };
  let off = Math.max(h.statedWidthMm ?? 0, h.statedHeightMm ?? 0, fields.ownBodyOffMm!) > limit;
  let widthSeen = false, heightSeen = false;
  if (h.opening) {
    const o = h.opening;
    const oc = rel(o);
    const oAlong = alongFrom(o, h.u, h.centre);
    // Across the wall the opening must go through all of ours: files often cut deeper than the wall, on one side
    // (its centre is then off the wall's), so its centre isn't compared there. Unread, its centre must be in our wall.
    const oAcross = acrossFrom(o, h.u, h.centre);
    const t = h.wallMm / 2;
    const across = oAcross ? Math.max(0, oAcross[0] + t, t - oAcross[1]) : Math.max(0, Math.abs(oc[1]) - t);
    fields.openingOffMm = round(Math.max(Math.abs(oc[0]), across, Math.abs(o.minMm[2] - h.z[0])));
    fields.openingWidthMm = oAlong ? round(Math.abs(oAlong[1] - oAlong[0] - holeWidth)) : null;
    fields.openingHeightMm = round(Math.abs(o.maxMm[2] - o.minMm[2] - holeHeight));
    off ||= Math.max(fields.openingOffMm, fields.openingWidthMm ?? 0, fields.openingHeightMm) > limit;
    widthSeen = oAlong !== null;
    heightSeen = true;
  }
  // The file's body against our door or window itself.
  const ac = rel(a);
  const aAlong = alongFrom(a, h.u, h.centre);
  const doorMid = (h.door.along[0] + h.door.along[1]) / 2;
  const sides = aAlong ? [Math.abs(aAlong[0] - h.door.along[0]), Math.abs(aAlong[1] - h.door.along[1])] : null;
  const ends = [Math.abs(a.minMm[2] - h.door.z[0]), Math.abs(a.maxMm[2] - h.door.z[1])];
  const beyond = (sides ? Math.max(...sides) : Math.abs(ac[0] - doorMid)) > trimMm || Math.max(...ends) > trimMm || Math.abs(ac[1] - (h.fillAcrossMm ?? 0)) > (h.fillAcrossMm !== null ? limit : h.wallMm / 2 + limit);
  const gap = Math.max(...(sides ?? [Math.abs(ac[0] - doorMid)]), ...ends);
  if (beyond) {
    fields.bodyBeyondTrim = true;
    off = true;
  } else if (gap > limit) fields.bodyDiffers = true;
  const bodyWidth = sides !== null && Math.max(...sides) <= limit;
  const bodyHeight = Math.max(...ends) <= limit;
  let unknown = false;
  if (!widthSeen && !bodyWidth) {
    // Unstated, the body is what there is to compare with: a body of another width is off.
    if (!h.statesWidth && sides !== null) off = true;
    else unknown = true;
  }
  if (!heightSeen && !bodyHeight) {
    if (!h.statesHeight) off = true;
    else unknown = true;
  }
  // No opening: the body's centre along the wall and its bottom give the place.
  if (!h.opening) off ||= Math.max(Math.abs(ac[0] - doorMid), Math.abs(a.minMm[2] - h.bottom)) > limit;
  if (!off && unknown) fields.sizeNotCompared = true;
  return { fit: off ? "off" : unknown ? "not_checked" : "within", fields };
}


/** Score how `text`, an IFC file, comes into MutinyBIM. */
export function scoreIfcImport(text: string, opts: ScoreIfcImportOptions): IfcImportScore {
  const step = readStep(text);
  const { objects, children } = fileObjects(step);
  const host: ModelState = opts.host ?? newModel();
  const notes: string[] = [];

  // The STEP row identifies one occurrence even if its name contains another product's GlobalId.
  const unreadable = new Map<number, { entity: string; reason: string }>();
  // Read, plan with the active packs, and land. The plan names each linked product's reason.
  const { source, plan, landed } = withUpgradePolicy(() => true, () => {
    const source = readIfcSource(text, {
      sourceId: "import-score", label: opts.fileName, disciplines: opts.disciplines ?? defaultDisciplines(),
      onUnreadable: (id, entity, reason) => unreadable.set(id, { entity, reason }),
    });
    const { registry, rules } = withModelStatePacks(host, () => ({ registry: activeClassRegistry(), rules: activePackSet().items(IFC_IMPORT_RULE_POINT) }));
    const plan = planIfcImport(source, { model: host, referenceId: "import-score", sourceKey: "score", registry, rules, collectLinkedReasons: true });
    const landed = landImport(host, plan.records);
    return { source, plan, landed };
  });
  const setAside = new Map<string, string>();
  for (const x of [...landed.dropped, ...landed.dependents]) setAside.set(x.id, x.reason);

  const products = new Set(source.products.map((p) => p.sourceId));
  const sharing = new Map<string, number>();
  for (const id of plan.converted.values()) sharing.set(id, (sharing.get(id) ?? 0) + 1);

  const objectIds = new Set(objects.map((o) => o.globalId));
  const extra = new Map<string, number>();
  for (const p of source.products) if (!objectIds.has(p.sourceId)) extra.set(p.entity, (extra.get(p.entity) ?? 0) + 1);
  if (extra.size > 0) notes.push(`The importer read ${[...extra].map(([e, n]) => `${n} ${e}`).join(", ")} that this score does not count as objects.`);
  const seenIds = new Map<string, number>();
  for (const o of objects) seenIds.set(o.globalId, (seenIds.get(o.globalId) ?? 0) + 1);
  const twice = [...seenIds].filter(([, n]) => n > 1);
  if (twice.length > 0) notes.push(`${twice.length} GlobalId${twice.length === 1 ? " is" : "s are"} used by more than one object (${twice.slice(0, 3).map(([g]) => g).join(", ")}${twice.length > 3 ? ", …" : ""}); the planner tracks converted records by GlobalId.`);

  const reasonFor = (o: FileObject): { outcome: "linked" | "not_mentioned"; reason?: string } => {
    const failure = unreadable.get(o.e.id);
    if (failure) {
      unreadable.delete(o.e.id);
      return { outcome: "linked", reason: `not read: ${failure.reason}` };
    }
    if (!products.has(o.globalId)) return { outcome: "not_mentioned" };
    return { outcome: "linked", reason: plan.linked?.get(o.globalId) ?? "the import gave no reason for it" };
  };

  const original = opts.shapes?.original;
  const native = opts.shapes ? withUpgradePolicy(() => true, () => opts.shapes!.native(landed.model)) : undefined;
  /** The original's shape: its own mesh, or else its parts' together. */
  const originalOf = (guid: string, seen = new Set<string>()): IfcShapeMeasure | null => {
    const own = original?.get(guid);
    if (own) return own;
    if (seen.has(guid)) return null;
    seen.add(guid);
    return union((children.get(guid) ?? []).flatMap((c) => originalOf(c, seen) ?? []));
  };
  /** The sources that became one record, without a whole and its own parts counted twice: a whole drawn on its own stands for its parts. */
  const sourcesOf = new Map<string, string[]>();
  for (const [guid, id] of plan.converted) sourcesOf.set(id, [...(sourcesOf.get(id) ?? []), guid]);
  const recordOriginals = new Map<string, IfcShapeMeasure | null>();
  const recordOriginal = (id: string): IfcShapeMeasure | null => {
    if (!recordOriginals.has(id)) recordOriginals.set(id, recordUnion(id));
    return recordOriginals.get(id) ?? null;
  };
  const recordUnion = (id: string): IfcShapeMeasure | null => {
    const set = new Set(sourcesOf.get(id) ?? []);
    const covered = new Set<string>();
    const cover = (g: string) => {
      for (const c of children.get(g) ?? []) if (!covered.has(c)) {
        covered.add(c);
        cover(c);
      }
    };
    for (const g of set) if (original?.has(g)) cover(g);
    return union([...set].filter((g) => !covered.has(g)).flatMap((g) => originalOf(g) ?? []));
  };

  const redrawnRecords = new Set<string>();
  const inWallRecords = new Set<string>();
  for (const o of objects) {
    const id = plan.converted.get(o.globalId);
    if (id === undefined) continue;
    if (REDRAWN.has(o.entity) || REDRAWN.has(o.readAs)) redrawnRecords.add(id);
    if (IN_WALL.has(o.entity) || IN_WALL.has(o.readAs)) inWallRecords.add(id);
  }
  const doorHole = doorHoles(step, source.products, original, landed.model);
  const rows: IfcImportScoreObject[] = [];
  const reasons = new Map<string, number>();
  for (const o of objects) {
    const base = {
      stepId: o.e.id,
      globalId: o.globalId,
      entity: o.entity,
      name: o.name,
      hasShape: o.hasShape,
      drawable: original ? original.has(o.globalId) : null,
    };
    const recordId = unreadable.has(o.e.id) ? undefined : plan.converted.get(o.globalId);
    if (recordId === undefined || !landed.model.elements[recordId]) {
      const r = recordId !== undefined
        ? { outcome: "linked" as const, reason: `the model refused it on landing: ${setAside.get(recordId) ?? "something it needs was refused"}` }
        : reasonFor(o);
      if (r.reason) reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + 1);
      rows.push({ ...base, outcome: r.outcome, ...(r.reason ? { reason: r.reason } : {}) });
      continue;
    }
    // A record any of whose sources we redraw (a stair, with its flights and landing) is redrawn for all of them.
    const redrawn = redrawnRecords.has(recordId);
    const common = { ...base, outcome: redrawn ? "redrawn" as const : "native" as const, elementId: recordId, sharedBy: sharing.get(recordId) ?? 1 };
    if (!native) {
      rows.push({ ...common, fit: "not_measured" });
      continue;
    }
    const n = native.get(recordId);
    if (!n) {
      rows.push({ ...common, fit: "no_body" });
      continue;
    }
    // Several objects of the file can make one record (a stair and its flights): each is compared as their union.
    const a = recordOriginal(recordId);
    if (!a) {
      rows.push({ ...common, fit: "not_measured" });
      continue;
    }
    if (redrawn) {
      // Position: the plan centre and the bottom. Width: the larger plan side. Height: the vertical size.
      const centre = (m: IfcShapeMeasure, i: number) => (m.minMm[i]! + m.maxMm[i]!) / 2;
      const span = (m: IfcShapeMeasure, i: number) => m.maxMm[i]! - m.minMm[i]!;
      const bottom = Math.abs(a.minMm[2] - n.minMm[2]);
      const side = (m: IfcShapeMeasure) => Math.max(span(m, 0), span(m, 1));
      const wallFrame = inWallRecords.has(recordId) ? n.plan : undefined;
      const along = wallFrame ? alongFrom(a, wallFrame.along, [0, 0]) : null;
      const widthMm = wallFrame && along
        ? round(Math.abs((along[1] - along[0]) - (wallFrame.alongMm[1] - wallFrame.alongMm[0])))
        : n.angled ? null : round(Math.abs(side(a) - side(n)));
      const heightMm = round(Math.abs(span(a, 2) - span(n, 2)));
      // A door or window the file states a size or an opening for is judged on what it states (`judgeDoor`). Its body
      // fields (offMm, widthMm, heightMm, depthMm) still compare the bodies.
      const hole = inWallRecords.has(recordId) && (sharing.get(recordId) ?? 1) === 1 ? doorHole(o.e.id, recordId) : null;
      const byFile = hole && (hole.statesWidth || hole.statesHeight || hole.opening) ? judgeDoor(hole, a, n) : null;
      const judge = (offMm: number, extra: { depthMm?: number | null } = {}) => {
        if (byFile) {
          rows.push({ ...common, fit: byFile.fit, offMm, ...extra, widthMm, heightMm, ...byFile.fields });
          return;
        }
        const off = Math.max(offMm, widthMm ?? 0, heightMm) > IFC_IMPORT_SCORE_LIMITS.offMm;
        rows.push({ ...common, fit: off ? "off" : "within", offMm, ...extra, widthMm, heightMm, ...(inWallRecords.has(recordId) ? { judgedBy: "body" as const } : {}) });
      };
      if (!inWallRecords.has(recordId)) {
        judge(round(Math.max(Math.abs(centre(a, 0) - centre(n, 0)), Math.abs(centre(a, 1) - centre(n, 1)), bottom)));
        continue;
      }
      // A door or window is placed along its wall, in its host wall's direction (`IfcShapeMeasure.plan`). Our body fills the wall's
      // thickness and a file's is often only the frame, so across the wall it is off only when the original's
      // centre lies outside our body's depth; how far the two centres are apart there is reported as depth.
      const frame = n.plan ?? (n.angled ? null : axisFrame(n));
      if (!frame) {
        // Pieces facing different ways at an angle: no one wall direction to measure along.
        const offMm = round(bottom);
        if (byFile) {
          judge(offMm, { depthMm: null });
          continue;
        }
        rows.push({ ...common, fit: Math.max(offMm, heightMm) > IFC_IMPORT_SCORE_LIMITS.offMm ? "off" : "not_checked", offMm, depthMm: null, widthMm, heightMm, judgedBy: "body" });
        continue;
      }
      const [ux, uy] = frame.along;
      const cx = centre(a, 0), cy = centre(a, 1);
      const onAlong = cx * ux + cy * uy, onAcross = -cx * uy + cy * ux;
      const alongMm = Math.abs(onAlong - (frame.alongMm[0] + frame.alongMm[1]) / 2);
      const outsideMm = Math.max(0, frame.acrossMm[0] - onAcross, onAcross - frame.acrossMm[1]);
      judge(round(Math.max(alongMm, outsideMm, bottom)), { depthMm: round(Math.abs(onAcross - (frame.acrossMm[0] + frame.acrossMm[1]) / 2)) });
      continue;
    }
    const offMm = round(boxGapMm(a, n));
    const volumePct = a.closed && n.closed && a.volumeM3 > 1e-12 ? round((Math.abs(n.volumeM3 - a.volumeM3) / a.volumeM3) * 100, 2) : null;
    const off = offMm > IFC_IMPORT_SCORE_LIMITS.offMm || (volumePct !== null && volumePct > IFC_IMPORT_SCORE_LIMITS.volumePct);
    rows.push({ ...common, fit: off ? "off" : volumePct === null ? "not_checked" : "within", offMm, volumePct });
  }
  const unmatched = new Map<string, number>();
  for (const { entity } of unreadable.values()) unmatched.set(entity, (unmatched.get(entity) ?? 0) + 1);
  for (const [entity, left] of unmatched) notes.push(`The reader left ${left} ${entity} unread that this score could not match to an object.`);

  return {
    format: IFC_IMPORT_SCORE_FORMAT,
    file: { name: opts.fileName, ...(opts.digest ? { digest: opts.digest } : {}), schema: step.schemas.join(", ") },
    limits: IFC_IMPORT_SCORE_LIMITS,
    engine: opts.shapes?.engine ?? null,
    counts: scoreCounts(rows, original !== undefined),
    linkedReasons: [...reasons].map(([reason, n]) => ({ reason, count: n })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
    objects: rows,
    notes,
    importSummary: plan.report.summary,
  };
}

function scoreCounts(rows: readonly IfcImportScoreObject[], measured: boolean): IfcImportScoreCounts {
  const count = (pred: (r: IfcImportScoreObject) => boolean) => rows.reduce((total, row) => total + Number(pred(row)), 0);
  const is = (outcome: IfcImportOutcome, fit?: IfcImportFit) => (r: IfcImportScoreObject) => r.outcome === outcome && (fit === undefined || r.fit === fit);
  return {
    objects: rows.length,
    withShape: count((r) => r.hasShape),
    drawable: measured ? count((r) => r.drawable === true) : null,
    native: count(is("native")),
    redrawn: count(is("redrawn")),
    linked: count(is("linked")),
    notMentioned: count(is("not_mentioned")),
    within: count(is("native", "within")),
    notChecked: count(is("native", "not_checked")),
    off: count(is("native", "off")),
    noBody: count(is("native", "no_body")),
    notMeasured: count(is("native", "not_measured")),
    redrawnWithin: count(is("redrawn", "within")),
    redrawnOff: count(is("redrawn", "off")),
    redrawnNotChecked: count(is("redrawn", "not_checked")),
    redrawnNoBody: count(is("redrawn", "no_body")),
    redrawnNotMeasured: count(is("redrawn", "not_measured")),
    redrawnBodyDiffers: count((r) => r.outcome === "redrawn" && r.bodyDiffers === true),
    redrawnSizeNotCompared: count((r) => r.outcome === "redrawn" && r.sizeNotCompared === true),
  };
}

/** Counts where more is better; every other count is better lower. `withShape`, `objects` and `notChecked` describe the file or the meshes, not the import, and are not compared. */
const MORE_IS_BETTER: ReadonlySet<keyof IfcImportScoreCounts> = new Set(["native", "redrawn", "within", "redrawnWithin", "drawable"]);
const NOT_COMPARED: ReadonlySet<keyof IfcImportScoreCounts> = new Set(["objects", "withShape", "notChecked", "redrawnBodyDiffers", "redrawnSizeNotCompared"]);
/** Counts added after the format was first written: a score saved before them is read without them. */
const ADDED_LATER: ReadonlySet<keyof IfcImportScoreCounts> = new Set(["redrawnBodyDiffers", "redrawnSizeNotCompared"]);

export interface IfcImportScoreChange {
  readonly count: keyof IfcImportScoreCounts;
  readonly before: number;
  readonly after: number;
}

export interface IfcImportScoreComparison {
  /** Counts that got worse. Any entry here or in `objectsWorse` means the newer run is worse. */
  readonly worse: readonly IfcImportScoreChange[];
  readonly better: readonly IfcImportScoreChange[];
  /** Objects whose outcome or fit got worse, by GlobalId. */
  readonly objectsWorse: readonly { readonly globalId: string; readonly entity: string; readonly before: string; readonly after: string }[];
  /** Why the two runs can't be compared fairly (different files, one measured shapes and the other didn't). Empty when they can. */
  readonly mismatch: readonly string[];
}

const RANK: Readonly<Record<string, number>> = { within: 5, not_checked: 4, not_measured: 3, off: 2, no_body: 1 };
const standing = (r: IfcImportScoreObject): string => (r.outcome === "native" || r.outcome === "redrawn" ? `${r.outcome} ${r.fit ?? "not_measured"}` : r.outcome);
/**
 * Higher is better: converted within the limits, then converted but less sure (not checked, not measured),
 * then converted but off, then converted with no body, then linked, then never mentioned. So one object
 * going from linked to native-but-off is not a worse object; the `off` count catches it.
 */
const rankOf = (r: IfcImportScoreObject): number => (r.outcome === "native" || r.outcome === "redrawn" ? 10 + (RANK[r.fit ?? "not_measured"] ?? 0) : r.outcome === "linked" ? 5 : 0);

/** Verify the comparison inputs of a saved score before treating it as a baseline.
 * Recompute counts with the scorer itself. Missing rows or counts must never turn a failure into a pass. */
export function isIfcImportScore(value: unknown): value is IfcImportScore {
  const s = value as Partial<IfcImportScore> | null;
  if (!s || s.format !== IFC_IMPORT_SCORE_FORMAT || typeof s.file?.name !== "string" || typeof s.file.schema !== "string"
    || (s.file.digest !== undefined && (typeof s.file.digest !== "string" || !/^sha384:[0-9a-f]{96}$/.test(s.file.digest)))
    || (s.engine !== null && typeof s.engine !== "string")
    || !Number.isFinite(s.limits?.offMm) || !Number.isFinite(s.limits?.volumePct)
    || !Array.isArray(s.objects) || !s.counts || s.objects.length !== s.counts.objects
    || !Array.isArray(s.notes) || !Array.isArray(s.linkedReasons) || typeof s.importSummary !== "string") return false;
  const ids = new Set<number>();
  for (const row of s.objects as readonly IfcImportScoreObject[]) {
    if (!row || !Number.isSafeInteger(row.stepId) || ids.has(row.stepId) || !isIfcGuid(row.globalId)
      || typeof row.entity !== "string" || typeof row.hasShape !== "boolean"
      || (s.engine === null ? row.drawable !== null : typeof row.drawable !== "boolean")) return false;
    ids.add(row.stepId);
    if (row.outcome === "native" || row.outcome === "redrawn") {
      if (typeof row.fit !== "string" || !Object.hasOwn(RANK, row.fit)) return false;
    } else if (row.outcome !== "linked" && row.outcome !== "not_mentioned") return false;
  }
  const expected = scoreCounts(s.objects, s.engine !== null);
  return (Object.keys(expected) as (keyof IfcImportScoreCounts)[]).every((key) => s.counts?.[key] === expected[key] || (ADDED_LATER.has(key) && s.counts?.[key] === undefined));
}

/** Compare two scores of the same file: what got worse, what got better. */
export function compareIfcImportScores(before: IfcImportScore, after: IfcImportScore): IfcImportScoreComparison {
  const mismatch: string[] = [];
  if (before.format !== IFC_IMPORT_SCORE_FORMAT || after.format !== IFC_IMPORT_SCORE_FORMAT) mismatch.push(`Both runs must be ${IFC_IMPORT_SCORE_FORMAT} scores.`);
  if (!before.file.digest || !after.file.digest) mismatch.push("A file digest is missing. Score both files with their byte digests before comparing.");
  else if (before.file.digest !== after.file.digest) mismatch.push(`The runs read different files (${before.file.name}, ${after.file.name}).`);
  if ((before.engine === null) !== (after.engine === null)) mismatch.push("One run measured shapes and the other didn't; score both with or both without shapes.");
  else if (before.engine !== after.engine) mismatch.push(`The runs drew the original with different engines (${before.engine}, ${after.engine}); score both with the same one.`);
  const trim = (s: IfcImportScore) => (s.limits as { readonly trimMm?: number } | undefined)?.trimMm;
  if (before.limits?.offMm !== after.limits?.offMm || before.limits?.volumePct !== after.limits?.volumePct
    || (trim(before) !== undefined && trim(after) !== undefined && trim(before) !== trim(after))) mismatch.push("The runs used different limits.");
  // A different source or measuring setup cannot establish a regression or improvement.
  if (mismatch.length > 0) return { mismatch, worse: [], better: [], objectsWorse: [] };
  const earlier = new Map<string, IfcImportScoreObject>();
  for (const r of before.objects) earlier.set(`${r.globalId}#${r.stepId}`, r);
  if (before.objects.length !== after.objects.length || after.objects.some((r) => !earlier.has(`${r.globalId}#${r.stepId}`))) {
    mismatch.push("The runs scored different object sets. Check the STEP IDs and GlobalIds before comparing.");
    return { mismatch, worse: [], better: [], objectsWorse: [] };
  }
  const worse: IfcImportScoreChange[] = [];
  const better: IfcImportScoreChange[] = [];
  for (const key of Object.keys(after.counts) as (keyof IfcImportScoreCounts)[]) {
    if (NOT_COMPARED.has(key)) continue;
    const a = before.counts?.[key];
    const b = after.counts[key];
    if (typeof a !== "number" || typeof b !== "number" || a === b) continue;
    const up = MORE_IS_BETTER.has(key) ? b > a : b < a;
    (up ? better : worse).push({ count: key, before: a, after: b });
  }
  const objectsWorse: IfcImportScoreComparison["objectsWorse"][number][] = [];
  for (const r of after.objects) {
    const was = earlier.get(`${r.globalId}#${r.stepId}`);
    if (was && rankOf(r) < rankOf(was)) objectsWorse.push({ globalId: r.globalId, entity: r.entity, before: standing(was), after: standing(r) });
  }
  return { worse, better, objectsWorse, mismatch };
}
