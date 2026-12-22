import { round, roundVec } from "../geometry";
import { defineExtensionPoint } from "../packs/contract";
import { activePackSet } from "../packs/scope";
import type { ViewCommand } from "../commands/views";
import type { Vec2 } from "../types";
import {
  detailComponent,
  type BattSpec,
  type ComponentPlacement,
  type DraftingCategory,
  type LinePattern,
  type LineWeight2D,
  type RegionFill,
} from "./detailing";
import {
  NOTE_LIMITS,
  paragraphsForCommand,
  paragraphsFromPlain,
  type NoteLeader,
  type NoteParagraph,
} from "./rich-text";
import type { DimSpec } from "./annotations";
import { transformDetailDimension } from "./detail-dimensions";
import { componentReuseProblem } from "./component-forms";
import { derivedId } from "../derived-id";
import { DETAIL_GROUP_MAX_LENGTH } from "../ids";

/**
 * Reusable 2D detail assemblies (`kernel.detail_assembly` v1).
 *
 * A detail assembly is a declarative, trade-neutral blueprint of 2D drafting
 * primitives (lines, polylines, rectangles, arcs, circles, splines, hatched
 * regions, detail components, repeating details, insulation batts, and rich
 * text notes) authored in local model millimetres relative to `(0, 0)`.
 *
 * Packs contribute their own standard details through `DETAIL_ASSEMBLY_POINT`.
 * `detailAssemblyCommands` expands any assembly deterministically into ordinary
 * `add_drawing_item` and `create_text_note` view commands with optional origin,
 * uniform scale, and rotation transforms, so every placed assembly syncs,
 * prints, edits, and undoes like hand-drafted detail work.
 */

export interface DetailAssemblyLineStyle {
  readonly weight?: LineWeight2D;
  readonly pattern?: LinePattern;
}

interface DetailAssemblyItemBase {
  /** Optional deterministic suffix appended to `idPrefix`; absent uses 1-based padded index. */
  readonly id?: string;
  readonly lineStyle?: DetailAssemblyLineStyle;
  readonly category?: DraftingCategory;
}

export type DetailAssemblyItemSpec =
  | (DetailAssemblyItemBase & {
      readonly kind: "line";
      readonly points: readonly [Vec2, Vec2];
    })
  | (DetailAssemblyItemBase & {
      readonly kind: "polyline";
      readonly points: readonly Vec2[];
      readonly closed?: boolean;
    })
  | (DetailAssemblyItemBase & {
      readonly kind: "rect";
      readonly points: readonly [Vec2, Vec2];
    })
  | (DetailAssemblyItemBase & {
      readonly kind: "arc";
      /** `[center, start, end]` in local model mm. */
      readonly points: readonly [Vec2, Vec2, Vec2];
      readonly ccw?: boolean;
    })
  | (DetailAssemblyItemBase & {
      readonly kind: "circle";
      /** `[center, edge]` in local model mm. */
      readonly points: readonly [Vec2, Vec2];
    })
  | (DetailAssemblyItemBase & {
      readonly kind: "spline";
      readonly points: readonly Vec2[];
      readonly closed?: boolean;
    })
  | (DetailAssemblyItemBase & {
      readonly kind: "region";
      readonly points: readonly Vec2[];
      readonly fill: RegionFill;
    })
  | (DetailAssemblyItemBase & {
      readonly kind: "component";
      readonly at: Vec2;
      readonly component: ComponentPlacement;
    })
  | (DetailAssemblyItemBase & {
      readonly kind: "repeat";
      readonly points: readonly [Vec2, Vec2];
      readonly component: ComponentPlacement;
    })
  | (DetailAssemblyItemBase & {
      readonly kind: "batt";
      readonly points: readonly [Vec2, Vec2];
      readonly batt: BattSpec;
    })
  | (DetailAssemblyItemBase & {
      readonly kind: "dimension";
      /** The measured points in local model mm (two, or the chain's points). */
      readonly points: readonly Vec2[];
      /**
       * What it measures and how it reads: kind, direction, offset (paper mm), text override, prefix, suffix, units and
       * terminators. A dimension in a detail measures its own points; it never follows another item, so there are no references.
       */
      readonly dim: Omit<DimSpec, "refs" | "anchors3d" | "axis3d">;
    })
  | {
      readonly id?: string;
      readonly kind: "text_note";
      /** Box top-left in local model mm. */
      readonly at: Vec2;
      /** Box width in paper mm. */
      readonly width: number;
      readonly height?: number | null;
      /** Rotation in degrees (paper frame). */
      readonly rotation?: number;
      /** Cap height in paper mm. */
      readonly textSize?: number;
      readonly lineSpacing?: number;
      readonly mask?: boolean;
      /** Structured paragraphs; takes precedence over `text` when provided. */
      readonly paragraphs?: readonly NoteParagraph[];
      /** Plain-text shorthand converted to paragraphs when `paragraphs` is absent. */
      readonly text?: string;
      /** Leader target point in local model mm. */
      readonly leader?: Vec2;
      /** Multiple leaders in local model mm. */
      readonly leaders?: readonly NoteLeader[];
    };

export interface DetailAssemblyDef {
  /** Stable registry id, e.g. `<pack>.<slug>`. */
  readonly id: string;
  /** Human-readable title shown in library browsers and palettes. */
  readonly name: string;
  /** Registered discipline id this assembly belongs to. */
  readonly discipline: string;
  /** Grouping category within the discipline (e.g. `"fittings"`, `"supports"`). */
  readonly category: string;
  /** Plain-language summary of what the detail illustrates. */
  readonly description?: string;
  /** Optional standard or reference manual citation. */
  readonly standardRef?: string;
  /** Recommended detail view scale denominator (e.g. `8` or `12`). */
  readonly defaultScale?: number;
  /** Nominal local width in model mm at scale 1. */
  readonly widthMm: number;
  /** Nominal local height in model mm at scale 1. */
  readonly heightMm: number;
  /** Ordered drafting items in local model mm relative to `(0, 0)`. */
  readonly items: readonly DetailAssemblyItemSpec[];
}

export interface DetailAssemblyFilter {
  readonly discipline?: string;
  readonly category?: string;
  readonly search?: string;
}

export interface DetailAssemblyExpandOptions {
  /** Target detail view or sheet id. */
  readonly ownerId: string;
  /** Prefix used to build deterministic item ids (`${idPrefix}-001`, ...). */
  readonly idPrefix: string;
  /** Insertion origin in owner coordinates (default `{ x: 0, y: 0 }`). */
  readonly origin?: Vec2;
  /** Uniform positive scale factor applied to coordinates and linear sizes (default `1`). */
  readonly scale?: number;
  /** Counter-clockwise rotation in degrees about the local origin before translation (default `0`). */
  readonly rotationDeg?: number;
  /** Optional detail group label attached to emitted drawing items. */
  readonly detailGroup?: string;
}

export const DETAIL_ASSEMBLY_POINT = defineExtensionPoint<DetailAssemblyDef>({
  id: "kernel.detail_assembly",
  version: 1,
  label: "Detail assemblies",
  idOf: (row) => row.id,
});

function allRows(): readonly DetailAssemblyDef[] {
  return activePackSet().memo("kernel.detail_assembly#rows", (set) => set.items(DETAIL_ASSEMBLY_POINT));
}

function rowIndex(): ReadonlyMap<string, DetailAssemblyDef> {
  return activePackSet().memo("kernel.detail_assembly#byId", (set) => new Map(set.items(DETAIL_ASSEMBLY_POINT).map((row) => [row.id, row] as const)));
}

/** Registered detail assemblies in the active pack set, optionally filtered by discipline, category, or search text. */
export function detailAssemblies(filter?: DetailAssemblyFilter): readonly DetailAssemblyDef[] {
  const rows = allRows();
  if (!filter) return rows;
  const discipline = filter.discipline?.trim().toLowerCase();
  const category = filter.category?.trim().toLowerCase();
  const search = filter.search?.trim().toLowerCase();
  return rows.filter((row) => {
    if (discipline && row.discipline.toLowerCase() !== discipline) return false;
    if (category && row.category.toLowerCase() !== category) return false;
    if (search) {
      const hay = `${row.id} ${row.name} ${row.category} ${row.description ?? ""} ${row.standardRef ?? ""}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });
}

/** Look up one registered detail assembly by id in O(1), or undefined when absent. */
export function detailAssemblyById(id: string): DetailAssemblyDef | undefined {
  return rowIndex().get(id);
}

function normAngleDeg(deg: number): number {
  const r = round(((((deg + 180) % 360) + 360) % 360) - 180);
  return r === -180 ? 180 : r;
}

function cleanLineStyle(style: DetailAssemblyLineStyle | undefined): DetailAssemblyLineStyle | undefined {
  if (!style) return undefined;
  if (style.weight === undefined && style.pattern === undefined) return undefined;
  return {
    ...(style.weight !== undefined ? { weight: style.weight } : {}),
    ...(style.pattern !== undefined ? { pattern: style.pattern } : {}),
  };
}

/** Shared by validation and expansion so inferred and sanitized suffixes cannot collide. */
export function detailAssemblyItemId(prefix: string, suffix: string | undefined, index: number): string {
  const cleanSuffix = suffix?.trim().replace(/[^A-Za-z0-9._:-]+/g, "-") || String(index + 1).padStart(3, "0");
  const full = `${prefix}-${cleanSuffix}`;
  return derivedId(full);
}

function clampNoteWidth(width: number): number {
  return round(Math.min(NOTE_LIMITS.maxWidthMm, Math.max(NOTE_LIMITS.minWidthMm, width)));
}

function scaleComponent(component: ComponentPlacement, scale: number, rotationDeg: number): ComponentPlacement {
  const sym = scale !== 1 && (component.widthMm === undefined || component.heightMm === undefined) ? detailComponent(component.symbolId) : undefined;
  const widthMm = component.widthMm !== undefined ? round(component.widthMm * scale) : sym ? round(sym.widthMm * scale) : undefined;
  const heightMm = component.heightMm !== undefined ? round(component.heightMm * scale) : sym ? round(sym.heightMm * scale) : undefined;
  const spacingMm = component.spacingMm !== undefined ? round(component.spacingMm * scale) : undefined;
  const combinedRot = (component.rotationDeg ?? 0) + rotationDeg;
  const nextRot = combinedRot !== 0 ? normAngleDeg(combinedRot) : component.rotationDeg !== undefined ? 0 : undefined;
  return {
    symbolId: component.symbolId,
    ...(widthMm !== undefined ? { widthMm } : {}),
    ...(heightMm !== undefined ? { heightMm } : {}),
    ...(nextRot !== undefined ? { rotationDeg: nextRot } : {}),
    ...(component.mirror !== undefined ? { mirror: component.mirror } : {}),
    ...(spacingMm !== undefined ? { spacingMm } : {}),
    ...(component.options !== undefined ? { options: component.options } : {}),
  };
}

/**
 * Deterministically expand a `DetailAssemblyDef` into standard `add_drawing_item`
 * and `create_text_note` `ViewCommand`s ready for `executeCommand` or `batch_edits`.
 */
export function detailAssemblyCommands(assembly: DetailAssemblyDef, opts: DetailAssemblyExpandOptions): ViewCommand[] {
  const scale = opts.scale ?? 1;
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error(`detailAssemblyCommands: scale must be a positive finite number (got ${String(scale)})`);
  }
  const rotationDeg = opts.rotationDeg ?? 0;
  if (!Number.isFinite(rotationDeg)) {
    throw new Error(`detailAssemblyCommands: rotationDeg must be a finite number (got ${String(rotationDeg)})`);
  }
  const origin = opts.origin ?? { x: 0, y: 0 };
  if (!Number.isFinite(origin.x) || !Number.isFinite(origin.y)) {
    throw new Error("detailAssemblyCommands: origin must have finite x and y coordinates");
  }
  const prefix = opts.idPrefix.trim();
  if (!prefix) {
    throw new Error("detailAssemblyCommands: idPrefix must be non-empty");
  }
  const ownerId = opts.ownerId.trim();
  if (!ownerId) {
    throw new Error("detailAssemblyCommands: ownerId must be non-empty");
  }

  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const xform = (p: Vec2): Vec2 => {
    const sx = p.x * scale;
    const sy = p.y * scale;
    return roundVec({
      x: origin.x + sx * cos - sy * sin,
      y: origin.y + sx * sin + sy * cos,
    });
  };
  const isRightAngle = Math.abs(rotationDeg % 90) < 1e-6;
  const group = opts.detailGroup?.trim();
  const detailGroup = group ? derivedId(group, DETAIL_GROUP_MAX_LENGTH) : undefined;
  const out: ViewCommand[] = [];

  assembly.items.forEach((spec, index) => {
    // Definitions can also come from a file or script without going through capture.
    if (spec.kind === "component" || spec.kind === "repeat") {
      const problem = componentReuseProblem(spec.component);
      if (problem) throw new Error(problem);
    }
    const itemId = detailAssemblyItemId(prefix, spec.id, index);
    if (spec.kind === "text_note") {
      const paragraphs = spec.paragraphs ?? paragraphsFromPlain(spec.text ?? "");
      const leaders = spec.leaders?.map((l) => {
        if (l.anchor) throw new Error("A reusable detail cannot carry a leader anchored to a source model.");
        const bend = l.elbow ? xform(l.elbow) : undefined;
        return {
          to: xform(l.to),
          ...(bend ? { elbow: bend } : {}),
          ...(l.arrow ? { arrow: l.arrow } : {}),
        };
      });
      const noteRotation = spec.rotation !== undefined ? normAngleDeg(spec.rotation) : undefined;
      out.push({
        type: "create_text_note",
        itemId,
        ownerId,
        at: xform(spec.at),
        width: clampNoteWidth(spec.width),
        ...(spec.height !== undefined ? { height: spec.height } : {}),
        ...(noteRotation !== undefined ? { rotation: noteRotation } : {}),
        ...(spec.textSize !== undefined ? { textSize: spec.textSize } : {}),
        ...(spec.lineSpacing !== undefined ? { lineSpacing: spec.lineSpacing } : {}),
        ...(spec.mask !== undefined ? { mask: spec.mask } : {}),
        paragraphs: paragraphsForCommand(paragraphs),
        ...(spec.leader ? { leader: xform(spec.leader) } : {}),
        ...(leaders && leaders.length > 0 ? { leaders } : {}),
        ...(detailGroup ? { detailGroup } : {}),
      });
      return;
    }

    const lineStyle = cleanLineStyle(spec.lineStyle);
    const common = {
      type: "add_drawing_item" as const,
      itemId,
      ownerId,
      ...(lineStyle ? { lineStyle } : {}),
      ...(spec.category ? { category: spec.category } : {}),
      ...(detailGroup ? { detailGroup } : {}),
    };

    switch (spec.kind) {
      case "line":
        out.push({ ...common, shape: "line", points: [xform(spec.points[0]), xform(spec.points[1])] });
        break;
      case "polyline":
        out.push({
          ...common,
          shape: "polyline",
          points: spec.points.map(xform),
          ...(spec.closed !== undefined ? { closed: spec.closed } : {}),
        });
        break;
      case "rect": {
        const [a, b] = spec.points;
        if (isRightAngle) {
          out.push({ ...common, shape: "rect", points: [xform(a), xform(b)] });
        } else {
          // Non-orthogonal rotation turns a rectangle into a closed 4-vertex polyline so geometry stays exact.
          const corners: Vec2[] = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
          out.push({ ...common, shape: "polyline", points: corners.map(xform), closed: true });
        }
        break;
      }
      case "arc":
        out.push({
          ...common,
          shape: "arc",
          points: [xform(spec.points[0]), xform(spec.points[1]), xform(spec.points[2])],
          ...(spec.ccw !== undefined ? { ccw: spec.ccw } : {}),
        });
        break;
      case "circle":
        out.push({ ...common, shape: "circle", points: [xform(spec.points[0]), xform(spec.points[1])] });
        break;
      case "spline":
        out.push({
          ...common,
          shape: "spline",
          points: spec.points.map(xform),
          ...(spec.closed !== undefined ? { closed: spec.closed } : {}),
        });
        break;
      case "region":
        out.push({
          ...common,
          shape: "region",
          points: spec.points.map(xform),
          fill: { ...spec.fill },
        });
        break;
      case "component":
        out.push({
          ...common,
          shape: "component",
          points: [xform(spec.at)],
          component: scaleComponent(spec.component, scale, rotationDeg),
        });
        break;
      case "repeat":
        out.push({
          ...common,
          shape: "repeat",
          points: [xform(spec.points[0]), xform(spec.points[1])],
          component: scaleComponent(spec.component, scale, 0),
        });
        break;
      case "dimension": {
        // Direct add-on definitions need the same independence as captured and imported ones.
        const source: DimSpec = spec.dim;
        if (source.refs || source.anchors3d || source.axis3d || source.kind === "spot_coordinate" || source.kind === "spot_elevation") {
          throw new Error("A reusable dimension must measure the detail itself, without references to a source model.");
        }
        const dim = transformDetailDimension(source, rotationDeg, scale);
        if (typeof dim === "string") throw new Error(`detailAssemblyCommands: dimension "${itemId}": ${dim}`);
        out.push({ ...common, shape: "dimension", points: spec.points.map(xform), dim });
        break;
      }
      case "batt":
        out.push({
          ...common,
          shape: "batt",
          points: [xform(spec.points[0]), xform(spec.points[1])],
          batt: { thicknessMm: round(spec.batt.thicknessMm * scale) },
        });
        break;
    }
  });

  return out;
}
