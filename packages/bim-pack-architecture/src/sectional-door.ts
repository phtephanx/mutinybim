import { elementTypeValue, type BimElement, type ClassSolidPart, type ClassSolidsRow, type KindSolidContext } from "@permitzip/bim-kernel";
import { box, frame, holeOf } from "./opening-body";
import { sectionalBackroomMm, SECTIONAL_TRACK_WIDTH_MM } from "./opening-dimensions";

const PANEL_GAP_MM = 8;
const TRACK_HEIGHT_MM = 75;
/** Vertical tracks stand on the jambs, on the inside face of the wall, outside the clear opening. */
const TRACK_DEPTH_MM = 75;

function positive(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function sectionalBody(el: BimElement, ctx: KindSolidContext): readonly ClassSolidPart[] | null {
  if (el.kind !== "opening" || el.openingType !== "door" || el.classId !== "arch.sectional_door") return null;
  const host = ctx.elements[el.hostId];
  if (host?.kind !== "wall") return null;
  const h = holeOf(el, ctx, "lining");
  if (!h) return null;
  const wallHalf = h.wallMm / 2;
  const backroom = sectionalBackroomMm(el, ctx.elements);
  const sectionCount = Math.max(1, Math.min(32, Math.round(positive(elementTypeValue(ctx.elements, el, "architecture.sectional_section_count"), Math.ceil(el.height / 450)))));
  const panels: ClassSolidPart[] = [];
  frame(h, h.lo, panels);
  const panelHeight = el.height / sectionCount;
  for (let index = 0; index < sectionCount; index += 1) {
    const low = h.lo + index * panelHeight + PANEL_GAP_MM / 2;
    const high = h.lo + (index + 1) * panelHeight - PANEL_GAP_MM / 2;
    if (high > low) panels.push(box(h, h.a, h.b, -wallHalf, wallHalf, low, high));
  }
  const headroom = positive(elementTypeValue(ctx.elements, el, "architecture.keep_out_headroom_mm"), 450);
  const trackTop = h.hi + Math.max(0, headroom - 270);
  const trackBase = trackTop - TRACK_HEIGHT_MM;
  // Same side as the fixed keep-out zones. Keep prism outlines counterclockwise on either face.
  const inside = el.values?.["host.side"] === -1 ? -1 : 1;
  for (const at of [h.a - SECTIONAL_TRACK_WIDTH_MM, h.b]) {
    const track = (depth: number, bottom: number, top: number) => {
      const near = inside * wallHalf;
      const far = inside * (wallHalf + depth);
      return box(h, at, at + SECTIONAL_TRACK_WIDTH_MM, Math.min(near, far), Math.max(near, far), bottom, top);
    };
    panels.push(track(TRACK_DEPTH_MM, h.lo, trackBase), track(backroom, trackBase, trackTop));
  }
  return panels;
}

export const SECTIONAL_DOOR_BODY: ClassSolidsRow = {
  classId: "arch.sectional_door",
  label: "Sectional door panels and track envelope",
  solids: sectionalBody,
};
