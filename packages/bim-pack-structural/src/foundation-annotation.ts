import { lengthText, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { outlineExtent, readFootingSteps } from "./footing-outline";
import { drawnFootingThicknessMm } from "./bodies";
import { frameSupportsOf, type FrameFooting } from "./frame";
import { foundationCandidates, foundationPad } from "./load-path";
import { foundationDisplayMark } from "./foundation-types";

/**
 * What a column's foundation annotation reads, and from where. Nothing is copied: the footing's mark, size and
 * top of footing are read off the footing itself each time, so editing the footing edits the annotation.
 *
 * Which footing a column stands on:
 * 1. the footing the engineer named on the column (`struct.footing`, an element id), when it exists; else
 * 2. the unique supporting pad, directly or through a pedestal, by the load path’s bearing test, or
 * 3. no answer: "none" when nothing is under it, "ambiguous" when two or more footings qualify. Proximity alone
 *    is never enough, and an ambiguous column is left for a person to settle.
 *
 * The compact key uses the base plate notes the engineer states on the column
 * (`struct.base_plate` for the mark, `struct.base_plate_size`), each printed as typed.
 */

export type FootingChoice =
  | { readonly kind: "ok"; readonly footingId: string; readonly how: "named" | "geometry" }
  | { readonly kind: "none" }
  | { readonly kind: "ambiguous"; readonly candidateIds: readonly string[] }
  | { readonly kind: "named_missing"; readonly name: string };

const own = (el: BimElement, key: string): unknown => (el as { readonly values?: Readonly<Record<string, unknown>> }).values?.[key];
const textOf = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** The footings that could be under a column by the load path's own test. */
export function footingCandidates(model: Pick<ModelState, "elements">, columnId: string): readonly FrameFooting[] {
  const supports = frameSupportsOf(model);
  const col = supports.columnById.get(columnId);
  if (!col) return [];
  return foundationCandidates(supports.footings, col);
}

export function footingFor(model: Pick<ModelState, "elements">, column: BimElement): FootingChoice {
  const named = textOf(own(column, "struct.footing"));
  if (named) {
    const f = model.elements[named];
    return f?.kind === "component" && !("deleted" in f && f.deleted) && foundationPad(frameSupportsOf(model).footings, named) ? { kind: "ok", footingId: named, how: "named" } : { kind: "named_missing", name: named };
  }
  const found = footingCandidates(model, column.id);
  if (found.length === 1 && found[0]) return { kind: "ok", footingId: found[0].id, how: "geometry" };
  if (found.length > 1) return { kind: "ambiguous", candidateIds: found.map((f) => f.id) };
  return { kind: "none" };
}

export interface FoundationCallout {
  /** Leg 1: the column's section (and typed grade note) over its base plate. Empty lines are absent. */
  readonly column: readonly string[];
  /** Leg 2: the footing's mark and size over its top of footing, or one flagged line when the footing is in question. */
  readonly footing: readonly string[];
  /** Why leg 2 is flagged (ambiguous, or the named footing is gone); null when it is not. */
  readonly flagged: "ambiguous" | "named_missing" | null;
}

/** The two legs' lines. A value that is not there leaves no line and no placeholder. */
export function foundationCallout(model: Pick<ModelState, "elements">, column: BimElement, sectionName: string | null, units: "imperial" | "metric"): FoundationCallout {
  const note = textOf(own(column, "struct.grade_note"));
  const sectionLine = [sectionName, note ? `[${note}]` : ""].filter((x) => x).join(" ");
  const plate = [textOf(own(column, "struct.base_plate")), textOf(own(column, "struct.base_plate_size"))].filter((x) => x).join(" ");
  const columnLines = [sectionLine, plate].filter((x) => x);
  const choice = footingFor(model, column);
  const footing: string[] = [];
  if (choice.kind === "ambiguous" || choice.kind === "named_missing") return { column: columnLines, footing: ["?"], flagged: choice.kind };
  if (choice.kind === "ok") {
    const f = model.elements[choice.footingId];
    const frame = foundationPad(frameSupportsOf(model).footings, choice.footingId);
    if (f && f.kind === "component") {
      // The type's mark when the footing names a foundation type; the mark typed on the footing otherwise, as before.
      const mark = foundationDisplayMark(model.elements, f) ?? "";
      // A polygon's schedule dimensions describe its extents. The original
      // rectangular size can be stale, and stepped bottoms have no single depth.
      const extent = outlineExtent(f.values, f.size);
      const steps = readFootingSteps(f.values);
      const thickness = steps.kind === "none" ? drawnFootingThicknessMm(model.elements, f) : null;
      const dims = [extent.x, extent.y, thickness].filter((n): n is number => typeof n === "number" && n > 0).map((n) => lengthText(n, units).replace(/ /g, "")).join("X");
      const depth = steps.kind === "ok" ? "THK VARIES" : steps.kind === "invalid" ? "CHECK THK" : "";
      const head = [mark, frame?.outline ? "EXTENTS" : "", dims, depth].filter((x) => x).join(" ");
      if (head) footing.push(head);
      if (frame) footing.push(lengthText(frame.topZMm, units));
    }
  }
  const baseNote = textOf(own(column, "struct.base_note"));
  if (baseNote) footing.push(`[${baseNote}]`);
  return { column: columnLines, footing, flagged: null };
}
