import { OPENING_VOID_ROW, hostLineOf, type Level, type ModelState, type Vec2 } from "@permitzip/bim-kernel";
import { measure, measureIn, type Measure } from "@permitzip/bim-units";
import type { ScriptContext } from "./context";
import type { PlanPoint } from "./kit-building";
import { onWorking } from "./working";

export type PassageSection =
  | { readonly kind: "space_section"; readonly space: string; readonly from: PlanPoint; readonly to: PlanPoint }
  | { readonly kind: "door_opening"; readonly opening: string };

export interface PassageBottleneckSpec {
  /** Exact level id. All sections must be on this level. */
  readonly level: string;
  /** Order is retained. The helper doesn't infer that these sections connect. */
  readonly sections: readonly PassageSection[];
}

export type PassageSectionEvidence = {
  readonly sectionIndex: number;
  readonly kind: PassageSection["kind"];
  readonly sourceId: string;
} & (
  | { readonly status: "measured"; readonly modeledWidth: Measure; readonly hostId?: string }
  | { readonly status: "not_checked"; readonly reason: string }
);

export type PassageBottleneckEvidence = {
  readonly scope: "selected_modeled_widths_only";
  readonly level: string;
  readonly sections: readonly PassageSectionEvidence[];
} & (
  | { readonly status: "measured"; readonly limitingWidth: Measure; readonly limitingSectionIndexes: readonly number[] }
  | { readonly status: "not_checked"; readonly reason: string }
);

const MAX_SECTIONS = 32;

function pointMm(point: PlanPoint): Vec2 | null {
  if (point.x.kind !== "length" || point.y.kind !== "length") return null;
  const x = measureIn(point.x, "mm");
  const y = measureIn(point.y, "mm");
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/** Recognize an existing exact four-edge outline, not the box of an arbitrary polygon. */
function rectangle(outline: readonly Vec2[]): { x0: number; x1: number; y0: number; y1: number } | null {
  if (outline.length !== 4 || outline.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null;
  const xs = [...new Set(outline.map((p) => p.x))].sort((a, b) => a - b);
  const ys = [...new Set(outline.map((p) => p.y))].sort((a, b) => a - b);
  const [x0, x1] = xs;
  const [y0, y1] = ys;
  if (xs.length !== 2 || ys.length !== 2 || x0 === undefined || x1 === undefined || y0 === undefined || y1 === undefined) return null;
  if (new Set(outline.map((p) => `${p.x},${p.y}`)).size !== 4) return null;
  for (const [i, p] of outline.entries()) {
    const next = outline[(i + 1) % outline.length];
    if (!next || (next.x === p.x) === (next.y === p.y)) return null;
  }
  return { x0, x1, y0, y1 };
}

/** Whole micrometres, the precision plan points are kept to, so 10,914.4 - 10,000 equals an authored 914.4. */
const micrometres = (mm: number): number => Math.round(mm * 1000);

/** Equal apart from the noise of a unit conversion, which is far below a micrometre. */
const sameMm = (a: number, b: number): boolean => Math.abs(a - b) < 0.0001;

/**
 * The point is the saved edge itself, or the point the kit would have saved there (whole micrometres).
 * A saved edge can lie between whole micrometres, so rounding alone would miss it. Never move a point to the nearest side.
 */
const onEdge = (pointMm: number, edgeMm: number): boolean =>
  sameMm(pointMm, edgeMm) || sameMm(micrometres(pointMm) / 1000, edgeMm);
const between = (pointMm: number, low: number, high: number): boolean =>
  pointMm > low && pointMm < high && !onEdge(pointMm, low) && !onEdge(pointMm, high);

type Width = { readonly mm: number; readonly hostId?: string } | { readonly reason: string };

function sectionWidth(model: ModelState, level: Level, section: Extract<PassageSection, { kind: "space_section" }>): Width {
  const space = model.elements[section.space];
  if (space?.kind !== "space") return { reason: "Read a native space by its id." };
  if (space.levelId !== level.id) return { reason: "The space is not on the selected level." };
  if (space.bounds.kind !== "outline" || space.origin.kind !== "drawn") {
    return { reason: "This check needs a drawn space outline. Traced, wall-bounded and room-aggregate spaces are not checked." };
  }
  const box = rectangle(space.bounds.outline);
  if (!box) return { reason: "The space outline is not a supported axis-aligned rectangle." };
  const from = pointMm(section.from);
  const to = pointMm(section.to);
  if (!from || !to) return { reason: "Both plan points must be finite lengths." };
  if (sameMm(from.x, to.x) && between(from.x, box.x0, box.x1) && onEdge(Math.min(from.y, to.y), box.y0) && onEdge(Math.max(from.y, to.y), box.y1)) {
    return { mm: micrometres(box.y1 - box.y0) / 1000 };
  }
  if (sameMm(from.y, to.y) && between(from.y, box.y0, box.y1) && onEdge(Math.min(from.x, to.x), box.x0) && onEdge(Math.max(from.x, to.x), box.x1)) {
    return { mm: micrometres(box.x1 - box.x0) / 1000 };
  }
  return { reason: "The endpoints must run square across opposite sides inside the outline, not along its edge or through its corners." };
}

function doorWidth(model: ModelState, level: Level, section: Extract<PassageSection, { kind: "door_opening" }>): Width {
  const opening = model.elements[section.opening];
  if (opening?.kind !== "opening" || opening.openingType !== "door") return { reason: "Read an authored native door by its id." };
  const wall = model.elements[opening.hostId];
  if (wall?.kind !== "wall") return { reason: "Read the door's native host wall. Missing or unsupported hosts are not checked." };
  if (wall.placement && "levelId" in wall.placement ? wall.placement.levelId !== level.id : wall.partition?.level !== level.name) {
    return { reason: "The host wall is not known to be on the selected level." };
  }
  const line = hostLineOf(wall, model.elements);
  const length = line ? Math.hypot(line.end.x - line.start.x, line.end.y - line.start.y) : 0;
  const voidProfile = OPENING_VOID_ROW.voidOf(opening, wall, model.elements)?.profile ?? [];
  const [bottomLeft, bottomRight, topRight] = voidProfile;
  if (!Number.isFinite(length) || length <= 0 || !Number.isFinite(opening.width) || opening.width <= 0 ||
      !bottomLeft || !bottomRight || !topRight || bottomLeft.x >= bottomRight.x || bottomRight.y >= topRight.y ||
      voidProfile.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.x > length)) {
    return { reason: "A positive rectangular opening within the host line could not be read." };
  }
  return { mm: opening.width, hostId: wall.id };
}

/** Measure only the supplied sections. A missing row prevents a limiting width. */
export function passageBottleneckEvidence(ctx: ScriptContext, spec: PassageBottleneckSpec): PassageBottleneckEvidence {
  return onWorking(ctx, "building.passageBottleneckEvidence", (model) => {
    const base = { scope: "selected_modeled_widths_only", level: spec.level } as const;
    if (spec.sections.length === 0 || spec.sections.length > MAX_SECTIONS) {
      return { ...base, status: "not_checked", sections: [], reason: `Supply 1 to ${MAX_SECTIONS} sections to compare.` };
    }
    const level = model.elements[spec.level];
    if (level?.kind !== "level") return { ...base, status: "not_checked", sections: [], reason: "Read the selected level by its exact id." };
    const sections: PassageSectionEvidence[] = [];
    let min = Infinity;
    let limitingSectionIndexes: number[] = [];
    for (const [sectionIndex, section] of spec.sections.entries()) {
      const { kind } = section;
      const sourceId = kind === "door_opening" ? section.opening : section.space;
      const width = kind === "door_opening" ? doorWidth(model, level, section) : sectionWidth(model, level, section);
      if ("reason" in width || !Number.isFinite(width.mm) || width.mm <= 0) {
        sections.push({ sectionIndex, kind, sourceId, status: "not_checked", reason: "reason" in width ? width.reason : "The modeled width is not finite and positive." });
        continue;
      }
      sections.push({
        sectionIndex, kind, sourceId, status: "measured", modeledWidth: measure("length", width.mm, "mm"),
        ...(width.hostId === undefined ? {} : { hostId: width.hostId }),
      });
      if (micrometres(width.mm) < micrometres(min)) {
        min = width.mm;
        limitingSectionIndexes = [sectionIndex];
      } else if (micrometres(width.mm) === micrometres(min)) {
        limitingSectionIndexes.push(sectionIndex);
      }
    }
    if (sections.some((row) => row.status === "not_checked")) {
      return { ...base, status: "not_checked", sections, reason: "At least one selected section could not be measured. No limiting width is reported." };
    }
    return { ...base, status: "measured", sections, limitingWidth: measure("length", min, "mm"), limitingSectionIndexes };
  });
}
