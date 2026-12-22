// SPDX-License-Identifier: Apache-2.0
import type { Command, GridHeadSettings } from "@permitzip/bim-kernel";

/**
 * S-530: grid head jogging. The same eight synthetic grid lines on three plans of one level:
 *
 * - Left: automatic jogging off. The bubbles of Q.3, Q.4, R and S, and of W and X, sit on top of each other.
 * - Middle: the default. The plan jogs the overlapping bubbles apart with a slanted leader; the lines and the
 *   widely spaced grids 41 and 42 do not move.
 * - Right: the S head is placed by hand (18 paper mm from its line) and the automatic layout leaves it where it is.
 *
 * Jogging is drawing-only: every grid keeps its true position, name and id. Synthetic, in its own group, shown only on S-530.
 */
const FT = 304.8;
const X0 = 360_000;
const Y0 = 560_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });

export const GRID_HEADS_GROUP = "group-s530-grid-heads";
export const GRID_HEADS_SHEET = "sheet-s530";
export const GRID_HEADS_VIEWS = { off: "view-s530-off", auto: "view-s530-auto", manual: "view-s530-manual" } as const;
/** Grid id and name, nearest-first: four 18 inch apart, a pair of horizontal grids 18 inches apart, and two grids 8 ft apart. */
export const GRID_HEADS_GRIDS = [
  { id: "s530-q3", label: "Q.3", from: [0, -3], to: [0, 15] },
  { id: "s530-q4", label: "Q.4", from: [1.5, -3], to: [1.5, 15] },
  { id: "s530-r", label: "R", from: [3, -3], to: [3, 15] },
  { id: "s530-s", label: "S", from: [4.5, -3], to: [4.5, 15] },
  { id: "s530-n1", label: "41", from: [12, -3], to: [12, 15] },
  { id: "s530-n2", label: "42", from: [20, -3], to: [20, 15] },
  { id: "s530-w", label: "W", from: [-4, 6], to: [24, 6] },
  { id: "s530-x", label: "X", from: [-4, 7.5], to: [24, 7.5] },
] as const;

const view = (viewId: string, name: string, gridHeads?: GridHeadSettings): Command =>
  ({
    type: "create_view",
    viewId,
    name,
    viewType: "floor_plan",
    crop: { min: at(-1, 0), max: at(22, 12) },
    props: { level: "Level 1", scale: 64, discipline: "structure", groupDisplay: { [GRID_HEADS_GROUP]: "show" }, ...(gridHeads ? { gridHeads } : {}) },
  });

export function showcaseGridHeads(): readonly Command[] {
  return [
    ...GRID_HEADS_GRIDS.map(
      (g): Command =>
        ({ type: "create_element", elementId: g.id, kind: "grid", levelId: "L1", label: g.label, placement: { kind: "line", start: at(g.from[0], g.from[1]), end: at(g.to[0], g.to[1]) } }),
    ),
    { type: "create_group", groupId: GRID_HEADS_GROUP, name: "S-530 Grid heads", description: "Synthetic grids shown only on S-530.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids: GRID_HEADS_GRIDS.map((g) => g.id), groupId: GRID_HEADS_GROUP },
    view(GRID_HEADS_VIEWS.off, "Grid heads, automatic jogging off", { auto: false }),
    view(GRID_HEADS_VIEWS.auto, "Grid heads, automatic jogging"),
    view(GRID_HEADS_VIEWS.manual, "Grid heads, S placed by hand", { manual: { "s530-s": { a: -18 } } }),
    { type: "create_sheet", sheetId: GRID_HEADS_SHEET, number: "S-530", name: "GRID HEAD JOGGING", discipline: "structure", group: "Structural", sortOrder: 374 },
    { type: "place_viewport", viewportId: "vp-s530-off", sheetId: GRID_HEADS_SHEET, viewId: GRID_HEADS_VIEWS.off, center: { x: 170, y: 250 }, titleOffsetMm: { x: 0, y: 56 } },
    { type: "place_viewport", viewportId: "vp-s530-auto", sheetId: GRID_HEADS_SHEET, viewId: GRID_HEADS_VIEWS.auto, center: { x: 410, y: 250 }, titleOffsetMm: { x: 0, y: 56 } },
    { type: "place_viewport", viewportId: "vp-s530-manual", sheetId: GRID_HEADS_SHEET, viewId: GRID_HEADS_VIEWS.manual, center: { x: 650, y: 250 }, titleOffsetMm: { x: 0, y: 56 } },
    {
      type: "create_text_note",
      itemId: "note-s530-basis",
      ownerId: GRID_HEADS_SHEET,
      at: { x: 100, y: 420 },
      width: 650,
      textSize: 2.7,
      paragraphs: [
        { runs: [{ text: "GRID HEAD JOGGING", bold: true }] },
        { runs: [{ text: "1. LEFT: AUTOMATIC JOGGING OFF. MIDDLE: THE DEFAULT, THE PLAN JOGS OVERLAPPING BUBBLES APART. RIGHT: THE S HEAD IS PLACED BY HAND AND THE OTHERS RE-SPACE AROUND IT." }] },
        { runs: [{ text: "2. THE GRID LINES NEVER MOVE. JOGGING CHANGES THE DRAWING ONLY: EVERY GRID KEEPS ITS POSITION, NAME AND DIMENSIONS." }] },
        { runs: [{ text: "3. GRIDS 41 AND 42 CLEAR EACH OTHER AND PRINT STRAIGHT. SYNTHETIC DEMONSTRATION GRIDS." }] },
      ],
    },
  ];
}
