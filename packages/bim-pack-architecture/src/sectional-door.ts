import { elementTypeValue, hostLineOf, hostVoidsOf, wallBaseAtMm, type BimElement, type ClassSolidPart, type ClassSolidsRow, type KindSolidContext, type Vec2 } from "@permitzip/bim-kernel";

const PANEL_GAP_MM = 8;
const TRACK_WIDTH_MM = 50;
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
  const line = hostLineOf(host, ctx.elements);
  const hole = hostVoidsOf(ctx.elements, host.id).find((voidRow) => voidRow.elementId === el.id);
  if (!line || !hole || hole.profile.length < 4) return null;
  const dx = line.end.x - line.start.x;
  const dy = line.end.y - line.start.y;
  const length = Math.hypot(dx, dy);
  if (length <= 0) return null;
  const u = { x: dx / length, y: dy / length };
  const side = el.values?.["host.side"] === -1 ? -1 : 1;
  const n = { x: -u.y * side, y: u.x * side };
  const minS = Math.min(...hole.profile.map((point) => point.x));
  const maxS = Math.max(...hole.profile.map((point) => point.x));
  const sillMm = Math.min(...hole.profile.map((point) => point.y));
  const headMm = Math.max(...hole.profile.map((point) => point.y));
  const center = el.offset;
  const hostBase = wallBaseAtMm(host, center);
  const z0 = ctx.floorMm + hostBase + sillMm;
  const z1 = ctx.floorMm + hostBase + headMm;
  const wallHalf = Math.max(0, line.widthMm) / 2;
  const backroom = positive(elementTypeValue(ctx.elements, el, "architecture.keep_out_backroom_mm"), 2200);
  const sectionCount = Math.max(1, Math.min(32, Math.round(positive(elementTypeValue(ctx.elements, el, "architecture.sectional_section_count"), Math.ceil((headMm - sillMm) / 450)))));
  const point = (along: number, depth: number): Vec2 => ({
    x: line.start.x + u.x * along + n.x * depth,
    y: line.start.y + u.y * along + n.y * depth,
  });
  const prism = (outline: readonly Vec2[], bottom: number, top: number): ClassSolidPart => ({
    shape: { form: "prism", outline, z0: bottom, z1: top, category: "doors_windows", role: "architecture" },
  });
  const panels: ClassSolidPart[] = [];
  const panelHeight = (headMm - sillMm) / sectionCount;
  for (let index = 0; index < sectionCount; index += 1) {
    const low = z0 + index * panelHeight + PANEL_GAP_MM / 2;
    const high = z0 + (index + 1) * panelHeight - PANEL_GAP_MM / 2;
    if (high > low) panels.push(prism([point(minS, -wallHalf), point(maxS, -wallHalf), point(maxS, wallHalf), point(minS, wallHalf)], low, high));
  }
  const headroom = positive(elementTypeValue(ctx.elements, el, "architecture.keep_out_headroom_mm"), 450);
  const trackTop = z1 + Math.max(0, headroom - 270);
  const trackBase = trackTop - TRACK_HEIGHT_MM;
  for (const at of [minS - TRACK_WIDTH_MM, maxS]) {
    const vertical = [point(at, wallHalf), point(at + TRACK_WIDTH_MM, wallHalf), point(at + TRACK_WIDTH_MM, wallHalf + TRACK_DEPTH_MM), point(at, wallHalf + TRACK_DEPTH_MM)];
    panels.push(prism(vertical, z0, trackBase));
    const horizontal = [point(at, wallHalf), point(at + TRACK_WIDTH_MM, wallHalf), point(at + TRACK_WIDTH_MM, wallHalf + backroom), point(at, wallHalf + backroom)];
    panels.push(prism(horizontal, trackBase, trackBase + TRACK_HEIGHT_MM));
  }
  return panels;
}

export const SECTIONAL_DOOR_BODY: ClassSolidsRow = {
  classId: "arch.sectional_door",
  label: "Sectional door panels and track envelope",
  solids: sectionalBody,
};
