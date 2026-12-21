// SPDX-License-Identifier: Apache-2.0
import { modelAabb, type Command, type ModelState } from "@permitzip/bim-kernel";

/**
 * A-1096: a 3D view reaches what is set below its level. A fountain basin
 * sunk into a plaza deck, with a pump sump pit under one end of its floor:
 *
 * - Basin: 20 x 12 ft, its floor 2'-0" below the deck, 8 in. thick, with
 *   8 in. walls up to the deck's underside.
 * - Sump pit: 4 x 4 ft under the basin floor, its floor 6'-0" below the
 *   deck, with 8 in. walls up to the basin floor's underside.
 *
 * The saved 3D view is fitted to the basin and pit floors alone. A slab is
 * measured down its thickness, so the box starts below the pit floor and the
 * whole basin is in it; it used to be measured at its level only, and the
 * box started at Level 1 with everything here cut away. The sheet also
 * prints the model's default 3D box (a new 3D view with no box of its own):
 * a foot under the deepest body in the model, no longer a foot under Level 1.
 *
 * Synthetic, in its own group, shown only on A-1096.
 */
const FT = 304.8;
const IN = 25.4;
export const SUNKEN_BASIN_GROUP = "group-a1096-basin";
export const SUNKEN_BASIN_3D = "view-a1096-basin-3d";
export const SUNKEN_BASIN_SECTION = "view-a1096-basin-section";
export const SUNKEN_BASIN_SHEET = "sheet-a1096-basin";
export const SUNKEN_DECK = "a1096-deck";
export const SUNKEN_BASIN_FLOOR = "a1096-basin-floor";
export const SUNKEN_PIT_FLOOR = "a1096-pit-floor";

/** Clear of the campus and of every other witness. */
const X0 = 230_000;
const Y0 = 300_000;
const at = (xFt: number, yFt: number) => ({ x: Math.round(X0 + xFt * FT), y: Math.round(Y0 + yFt * FT) });

const DECK = { x0: 0, y0: 0, x1: 36, y1: 28 } as const;
const BASIN = { x0: 8, y0: 8, x1: 28, y1: 20 } as const;
const PIT = { x0: 22, y0: 12, x1: 26, y1: 16 } as const;
const DECK_IN = 6;
const FLOOR_IN = 8;
const WALL_IN = 8;
/** Tops below the deck, ft. */
export const SUNKEN_BASIN_FLOOR_TOP_FT = 2;
export const SUNKEN_PIT_FLOOR_TOP_FT = 6;
/** The pit floor's underside: the deepest point here, mm below Level 1. */
export const SUNKEN_PIT_BOTTOM_MM = Math.round(SUNKEN_PIT_FLOOR_TOP_FT * FT) + Math.round(FLOOR_IN * IN);

type Box = { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
const rect = (r: Box) => [at(r.x0, r.y0), at(r.x1, r.y0), at(r.x1, r.y1), at(r.x0, r.y1)];

/** The deck, the basin and the pit, in their group. */
export function showcaseSunkenBasin(): readonly Command[] {
  const ids: string[] = [];
  const slab = (elementId: string, outline: readonly { x: number; y: number }[], topFt: number, thicknessIn: number, mark: string, material: string, holes?: readonly (readonly { x: number; y: number }[])[]): Command => {
    ids.push(elementId);
    return {
      type: "create_element", elementId, kind: "slab", levelId: "L1",
      placement: { kind: "area", outline: [...outline], ...(holes ? { holes: holes.map((h) => [...h]) } : {}) },
      baseOffsetMm: -Math.round(topFt * FT),
      size: { thicknessMm: Math.round(thicknessIn * IN) },
      values: { mark, "material.id": material },
    };
  };
  // Walls stand outside the opening they line, their inner face on its edge, from `bottomFt` below the deck up to `topFt` below it.
  const o = WALL_IN / 2 / 12;
  const lining = (prefix: string, r: Box, bottomFt: number, topFt: number): Command[] => {
    const c = [[r.x0 - o, r.y0 - o], [r.x1 + o, r.y0 - o], [r.x1 + o, r.y1 + o], [r.x0 - o, r.y1 + o]] as const;
    return (["s", "e", "n", "w"] as const).map((side, i) => {
      const elementId = `${prefix}-wall-${side}`;
      ids.push(elementId);
      const a = c[i]!;
      const b = c[(i + 1) % 4]!;
      return {
        type: "create_element", elementId, kind: "wall", levelId: "L1",
        placement: { kind: "line", start: at(a[0], a[1]), end: at(b[0], b[1]) },
        baseOffsetMm: -Math.round(bottomFt * FT),
        size: { heightMm: Math.round((bottomFt - topFt) * FT), thicknessMm: Math.round(WALL_IN * IN) },
        values: { "material.id": "architecture.concrete_slab" },
      } satisfies Command;
    });
  };
  const floorUnderside = SUNKEN_BASIN_FLOOR_TOP_FT + FLOOR_IN / 12;
  const cmds: Command[] = [
    slab(SUNKEN_DECK, rect(DECK), 0, DECK_IN, "PLAZA DECK", "architecture.concrete_slab", [rect(BASIN)]),
    slab(SUNKEN_BASIN_FLOOR, rect(BASIN), SUNKEN_BASIN_FLOOR_TOP_FT, FLOOR_IN, "BASIN FLOOR", "architecture.concrete_slab", [rect(PIT)]),
    ...lining("a1096-basin", BASIN, SUNKEN_BASIN_FLOOR_TOP_FT, DECK_IN / 12),
    slab(SUNKEN_PIT_FLOOR, rect(PIT), SUNKEN_PIT_FLOOR_TOP_FT, FLOOR_IN, "SUMP PIT FLOOR", "architecture.concrete_slab"),
    ...lining("a1096-pit", PIT, SUNKEN_PIT_FLOOR_TOP_FT, floorUnderside),
  ];
  return [
    ...cmds,
    { type: "create_group", groupId: SUNKEN_BASIN_GROUP, name: "A-1096 Sunken Basin", description: "A fountain basin and its sump pit set below Level 1, shown only on A-1096.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", groupId: SUNKEN_BASIN_GROUP, ids },
  ];
}

const ftIn = (mm: number): string => {
  const inches = Math.round(Math.abs(mm) / IN);
  return `${Math.floor(inches / 12)}'-${inches % 12}"`;
};

/** The fitted 3D view, a section through the basin and the pit, and sheet A-1096. Run after `showcaseSunkenBasin`. */
export function showcaseSunkenBasinSheet(model: ModelState): readonly Command[] {
  const show = { [SUNKEN_BASIN_GROUP]: "show" as const };
  const fallback = modelAabb(model);
  const below = (mm: number) => (mm < 0 ? `${ftIn(mm)} below` : `${ftIn(mm)} above`);
  return [
    // Fitted to the two floors alone: the box comes out from below the pit floor to the next level.
    { type: "create_3d_view", viewId: SUNKEN_BASIN_3D, name: "A-1096 Sunken basin and sump pit", fit: { elementIds: [SUNKEN_BASIN_FLOOR, SUNKEN_PIT_FLOOR] }, lookFrom: "south_west", projection: "orthographic", showCropBox: false },
    { type: "set_view_properties", viewId: SUNKEN_BASIN_3D, props: { discipline: "architecture", scale: 96, groupDisplay: show } },
    {
      type: "create_view", viewId: SUNKEN_BASIN_SECTION, name: "Section through the basin and sump pit", viewType: "section",
      crop: { min: { x: 0, y: -Math.round(8 * FT) }, max: { x: Math.round(40 * FT), y: Math.round(2 * FT) } },
      props: {
        scale: 96, discipline: "architecture", groupDisplay: show,
        // West to east through the pit's middle, looking north.
        section: { start: at(-2, 14), end: at(38, 14), depthMm: Math.round(1 * FT), direction: 1, showInDisciplines: ["architecture"] },
      },
    },
    { type: "create_sheet", sheetId: SUNKEN_BASIN_SHEET, number: "A-1096", name: "SUNKEN BASIN IN 3D", discipline: "architecture", group: "Architectural", sortOrder: 1096, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_text_note", itemId: "note-a1096-basin", ownerId: SUNKEN_BASIN_SHEET, at: { x: 19, y: 21 }, width: 250, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "3D VIEWS REACH WHAT IS SET BELOW THE LEVEL", bold: true }] },
        { runs: [{ text: `A fountain basin ${SUNKEN_BASIN_FLOOR_TOP_FT}'-0" deep in the plaza deck, with a 4 x 4 ft sump pit under one end; the pit floor's underside is ${ftIn(SUNKEN_PIT_BOTTOM_MM)} below Level 1.` }] },
        { runs: [{ text: "The 3D view is fitted to the basin and pit floors alone. A slab counts down its thickness, so its box starts below the pit floor." }] },
        { runs: [{ text: `A new 3D view with no box of its own crops this model from ${below(fallback.min.z)} Level 1, a foot under its deepest body (site sewers and manholes here) instead of a foot under Level 1, up to ${below(fallback.max.z)} it.` }] },
        { runs: [{ text: "Script: documents.view3d(ctx, { name }) takes that box; fitElements fits it to elements." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-a1096-basin-3d", sheetId: SUNKEN_BASIN_SHEET, viewId: SUNKEN_BASIN_3D, center: { x: 120, y: 150 } },
    { type: "place_viewport", viewportId: "vp-a1096-basin-section", sheetId: SUNKEN_BASIN_SHEET, viewId: SUNKEN_BASIN_SECTION, center: { x: 255, y: 150 } },
  ];
}
