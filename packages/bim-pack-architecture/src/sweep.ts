import { SWEEP_SECTION_MAX_CORNERS, sectionSweepProblem, sweepOffsetLine, sweepSection, type BimElement, type ElementKindItem, type KindSolidShape, type PlanGraphic, type Vec2 } from "@permitzip/bim-kernel";
import { creationOnlyValueRefusal } from "./creation-only";
import { encodeRailingPath, parseRailingPath } from "./railing";

/**
 * A profile swept along a path (`architecture.sweep` → `IfcCovering` MOLDING): a cornice or band course run along a
 * facade, a sill or a drip, a ridge cap along a roof. One closed outline (`sectionOutline`, mm: `x` to the left of
 * travel, `y` up from the path) is carried along a plan path at `baseOffsetMm` above its level, mitred plumb at every
 * corner; a path whose last point is its first runs round as one loop with no ends. The body is the kernel's
 * `sweepSection`, so 3D, sections, clash checks and export read the same solid; what it is made of is its
 * `material.id`.
 */

export const SWEEP_KIND = "architecture.sweep";
/**
 * The plan path as text, `"x,y;x,y;…"` mm (`encodeSweepPoints`), beside a `line` placement: read when the sweep is
 * made. Kept for older peers and saved commands; it is a value, so it holds at most 400 characters (about eight points
 * at building coordinates). A longer path is drawn with a `polyline` placement (`elements:create_polyline`), which
 * carries up to `SWEEP_PATH_MAX_POINTS` (512) points as plan geometry.
 */
export const SWEEP_PATH_KEY = "architecture.sweep_path";
/**
 * The section outline, `"x,y;x,y;…"` mm (x to the left of travel, y up): read when the sweep is made. The create face
 * declares it `SWEEP_SECTION_MAX_LENGTH` long (`elements:create_long_values`), so a section of up to
 * `SWEEP_SECTION_MAX_CORNERS` (128) corners travels whole; an older peer takes 400 characters, about 30 to 40 corners.
 */
export const SWEEP_SECTION_KEY = "architecture.sweep_section";
/** The widest corner a section's text holds: 0.1 mm, as far from the path as a corner may be (20 m). */
const WIDEST_SECTION_CORNER = "-19999.9,-19999.9";
/**
 * The most characters `architecture.sweep_section` holds: `SWEEP_SECTION_MAX_CORNERS` corners and the first one
 * repeated, each the widest a corner can be written (`encodeSweepPoints`), so every section the sweep takes fits
 * (2,321). A 128-corner round section 12 in. across takes about 1,400 to 1,500.
 */
export const SWEEP_SECTION_MAX_LENGTH = (SWEEP_SECTION_MAX_CORNERS + 1) * (WIDEST_SECTION_CORNER.length + 1) - 1;

export interface SweepRecord {
  readonly id: string;
  readonly kind: typeof SWEEP_KIND;
  readonly levelId: string;
  readonly start: Vec2;
  readonly end: Vec2;
  /** The plan path through every point; a loop repeats its first point last. Absent: `start` → `end`. */
  readonly points?: readonly Vec2[];
  readonly sectionOutline: readonly Vec2[];
  /** The path's height above its level, mm. */
  readonly baseOffsetMm?: number;
  readonly values?: Readonly<Record<string, unknown>>;
}

type Elements = Readonly<Record<string, BimElement>>;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const isPoint = (v: unknown): v is Vec2 => typeof v === "object" && v !== null && num((v as { x?: unknown }).x) !== null && num((v as { y?: unknown }).y) !== null;
const tenth = (v: number): number => Math.round(v * 10) / 10 + 0;

/** Encode a plan path or a section as `"x,y;x,y;…"` (0.1 mm) for a command's values. */
export const encodeSweepPoints: (points: readonly Vec2[]) => string = encodeRailingPath;

/** Decode `"x,y;x,y;…"` (or a JSON point list) into points, or null. */
export function parseSweepPoints(raw: unknown): readonly Vec2[] | null {
  return parseRailingPath(raw);
}

/** The named sections `trimProfileSection` draws. */
export const TRIM_PROFILE_SHAPES = ["cornice", "band", "sill", "half_round"] as const;
export type TrimProfileShape = (typeof TRIM_PROFILE_SHAPES)[number];

/** Each named section's projection and height, mm, when none is asked for. */
const TRIM_PROFILE_SIZES: Readonly<Record<TrimProfileShape, { readonly projection: number; readonly height: number }>> = {
  cornice: { projection: 304.8, height: 304.8 },
  band: { projection: 101.6, height: 254 },
  sill: { projection: 76.2, height: 76.2 },
  half_round: { projection: 127, height: 127 },
};

/**
 * A named sweep section, counter-clockwise, mm (0.1 mm), `x` out from the face or path and `y` up: `cornice` (a bed
 * fillet, a cove and a corona hanging below its line), `band` (a band course with a weathered top), `sill` (sloped)
 * or `half_round` (a ridge cap or roll centred on its line; its height is its projection unless given).
 */
export function trimProfileSection(shape: TrimProfileShape, projectionMm?: number, heightMm?: number): Vec2[] {
  const size = TRIM_PROFILE_SIZES[shape];
  const p = projectionMm ?? size.projection;
  const h = heightMm ?? (shape === "half_round" ? p : size.height);
  const pts: [number, number][] = (() => {
    switch (shape) {
      case "cornice": {
        const cove: [number, number][] = [];
        for (let i = 0; i <= 8; i++) {
          const t = (Math.PI / 2) * (i / 8);
          cove.push([0.82 * p - 0.7 * p * Math.cos(t), -0.82 * h + 0.62 * h * Math.sin(t)]);
        }
        return [[0, -h], [0.12 * p, -h], ...cove, [p, -0.2 * h], [p, 0], [0, 0]];
      }
      case "band":
        return [[0, 0], [p, 0], [p, h - 0.4 * p], [0.6 * p, h], [0, h]];
      case "sill":
        return [[0, 0], [p, 0], [p, 0.6 * h], [0, h]];
      case "half_round":
        return Array.from({ length: 13 }, (_, i): [number, number] => [p * Math.cos((Math.PI * i) / 12), h * Math.sin((Math.PI * i) / 12)]);
    }
  })();
  return pts.map(([x, y]) => ({ x: tenth(x), y: tenth(y) }));
}

/** A stored record as a sweep, or null when it isn't one in this shape (kept as stored). */
export function asSweep(el: BimElement): SweepRecord | null {
  const r = el as unknown as Record<string, unknown>;
  if (r.kind !== SWEEP_KIND || typeof r.levelId !== "string" || !isPoint(r.start) || !isPoint(r.end)) return null;
  if (!Array.isArray(r.sectionOutline) || r.sectionOutline.length < 3 || !r.sectionOutline.every(isPoint)) return null;
  if (r.points !== undefined && (!Array.isArray(r.points) || !r.points.every(isPoint))) return null;
  return r as unknown as SweepRecord;
}

/** The sweep's plan path: its points, else its two ends. */
export function sweepPath(s: SweepRecord): readonly Vec2[] {
  return s.points && s.points.length >= 2 ? s.points : [s.start, s.end];
}

/** True when the path runs round to its first point. */
export function sweepClosed(path: readonly Vec2[]): boolean {
  const first = path[0];
  const last = path[path.length - 1];
  return path.length >= 4 && first !== undefined && last !== undefined && tenth(first.x) === tenth(last.x) && tenth(first.y) === tenth(last.y);
}

/** Plan length of the path, mm (a loop includes its closing side). */
export function sweepLengthMm(s: SweepRecord): number {
  const path = sweepPath(s);
  let len = 0;
  for (let i = 1; i < path.length; i++) len += Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y);
  return len;
}

/** The section's width across the path and height, mm. */
export function sweepSectionSize(s: Pick<SweepRecord, "sectionOutline">): { readonly widthMm: number; readonly heightMm: number } {
  const xs = s.sectionOutline.map((p) => p.x);
  const ys = s.sectionOutline.map((p) => p.y);
  return { widthMm: Math.max(...xs) - Math.min(...xs), heightMm: Math.max(...ys) - Math.min(...ys) };
}

function levelElevation(elements: Elements, levelId: string): number | null {
  const l = elements[levelId];
  return l?.kind === "level" ? l.elevationMm : null;
}

/** The kernel body for a stored sweep at `floorMm` (its level's elevation), or null. */
export function sweepBody(s: SweepRecord, floorMm: number) {
  const z = floorMm + (s.baseOffsetMm ?? 0);
  const path = sweepPath(s).map((p) => ({ x: p.x, y: p.y, z }));
  return sweepSection(s.sectionOutline, path);
}

/** The section's two outer lines in plan, mitred at the corners like the body: how far in and out it reaches. */
function planEdges(path: readonly Vec2[], section: readonly Vec2[]): readonly [Vec2[], Vec2[]] {
  const xs = section.map((p) => p.x);
  return [sweepOffsetLine(path, Math.min(...xs)), sweepOffsetLine(path, Math.max(...xs))];
}

export const SWEEP_KIND_ROW: ElementKindItem = {
  kind: SWEEP_KIND,
  label: "Sweep",
  nature: "physical",
  newForOlderPeers: true,
  shape: {
    fields: [
      { name: "levelId", form: "id" },
      { name: "start", form: "point" },
      { name: "end", form: "point" },
      { name: "points", form: "points", optional: true },
      { name: "sectionOutline", form: "points" },
      { name: "baseOffsetMm", form: "number", optional: true },
    ],
    points: (el) => {
      const s = asSweep(el);
      return s ? sweepPath(s) : [];
    },
  },
  validateValues: (el, incoming) => creationOnlyValueRefusal(el, incoming, "sweep"),
  anchor: (el) => {
    const s = asSweep(el);
    return s ? { x: (s.start.x + s.end.x) / 2, y: (s.start.y + s.end.y) / 2 } : null;
  },
  create: {
    placements: ["line", "polyline"],
    // The section's text is the one value longer than 400 characters; the path's text (older peers) stays at 400.
    values: { [SWEEP_SECTION_KEY]: { maxLength: SWEEP_SECTION_MAX_LENGTH } },
    make(input, elements) {
      const placement = input.placement;
      if (placement.kind !== "line" && placement.kind !== "polyline") return { refused: "A sweep is drawn along a path: click its start, then each corner" };
      const section = parseSweepPoints(input.values?.[SWEEP_SECTION_KEY]);
      if (!section || section.length < 3) return { refused: `Give the sweep's section as ${SWEEP_SECTION_KEY}: at least three x,y corners in mm (x to the left of travel, y up)` };
      if (placement.kind === "polyline" && input.values?.[SWEEP_PATH_KEY] !== undefined) return { refused: `Give the sweep's path once: as the polyline's points, without ${SWEEP_PATH_KEY}` };
      // A polyline carries the path as geometry (a loop repeats its first point last when stored); a line, as text in a value.
      const rawPath = placement.kind === "polyline"
        ? (placement.closed ? [...placement.points, placement.points[0]!] : placement.points)
        : (parseSweepPoints(input.values?.[SWEEP_PATH_KEY]) ?? [placement.start, placement.end]);
      const path = rawPath.map((p) => ({ x: tenth(p.x), y: tenth(p.y) }));
      const outline = section.map((p) => ({ x: tenth(p.x), y: tenth(p.y) }));
      const baseOffsetMm = num(input.values?.["architecture.base_offset_mm"]) ?? 0;
      const problem = sectionSweepProblem(outline, path.map((p) => ({ ...p, z: 0 })));
      if (problem) return { refused: problem };
      const lvl = elements[input.levelId];
      const levelName = lvl?.kind === "level" ? lvl.name : input.levelId;
      const closed = sweepClosed(path);
      // The line placement runs from the first point to the last different one (a loop's last corner).
      const end = closed ? path[path.length - 2]! : path[path.length - 1]!;
      const { [SWEEP_PATH_KEY]: _path, [SWEEP_SECTION_KEY]: _section, ...values } = input.values ?? {};
      const rec: SweepRecord = {
        id: input.id,
        kind: SWEEP_KIND,
        levelId: input.levelId,
        start: path[0]!,
        end,
        ...(path.length > 2 ? { points: path } : {}),
        sectionOutline: outline,
        ...(baseOffsetMm !== 0 ? { baseOffsetMm } : {}),
        ...(Object.keys(values).length > 0 ? { values } : {}),
      };
      return {
        ...rec,
        ...(input.typeId ? { typeId: input.typeId } : {}),
        partition: { level: levelName, zone: "*", discipline: "architecture" },
        version: 0,
        authoredRev: {},
      } as unknown as BimElement;
    },
  },
  planGraphics(el, ctx) {
    const s = asSweep(el);
    if (!s || s.levelId !== ctx.levelId || ctx.lookingUp) return null;
    const path = sweepPath(s);
    const closed = sweepClosed(path);
    const [inner, outer] = planEdges(path, s.sectionOutline);
    if (inner.length < 2 || outer.length < 2) return null;
    const out: PlanGraphic[] = [
      { form: "polyline", points: inner, closed: false, pen: "thin" },
      { form: "polyline", points: outer, closed: false, pen: "thin" },
    ];
    if (!closed) {
      out.push({ form: "line", a: inner[0]!, b: outer[0]!, pen: "thin" });
      out.push({ form: "line", a: inner[inner.length - 1]!, b: outer[outer.length - 1]!, pen: "thin" });
    }
    return out;
  },
  solid(el, ctx) {
    const s = asSweep(el);
    if (!s) return null;
    const body = sweepBody(s, levelElevation(ctx.elements, s.levelId) ?? ctx.floorMm);
    if (!body) return null;
    const shape: KindSolidShape = { form: "mesh", positionsMm: body.positionsMm, indices: body.indices, uvs: body.uvs, convex: body.convex, category: "walls", role: "architecture" };
    return shape;
  },
};
