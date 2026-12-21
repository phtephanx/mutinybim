// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";
import { CIVIL_CLASS, CIVIL_MATERIAL, type CivilClassId } from "@permitzip/bim-pack-civil";

/**
 * A-1095: water as a material. A small pool in a concrete deck and a pond in
 * a lawn beside it, each built the same way: a basin floor, and over it a
 * slab of water whose top is the water line.
 *
 * - Pool: a recessed tiled floor 5'-0" down, tiled basin walls, and a slab of
 *   `civil.water_pool` 6 in. below the deck.
 * - Pond: a gravel bottom under a slab of `civil.water_pond` 4 in. below the
 *   lawn, whose edge is the bank.
 *
 * Plans draw the water symbol on both (the materials' `surfaceHatch:
 * "water"`); the section shows the water from its line down to the floor;
 * the saved realistic view sees through the pool to its tile and reflects
 * the sky off the darker pond. Its elements sit in a group shown only here.
 */
const FT = 304.8;
const IN = 25.4;
export const WATER_FEATURES_GROUP = "group-a1095-water";
export const WATER_FEATURES_PLAN = "view-a1095-water-plan";
export const WATER_FEATURES_SECTION = "view-a1095-water-section";
export const WATER_FEATURES_3D = "view-a1095-water-3d";
export const WATER_FEATURES_SHEET = "sheet-a1095-water";
export const POOL_WATER = "a1095-pool-water";
export const POND_WATER = "a1095-pond-water";

// Clear of the campus and of every other witness.
const X0 = 500_000;
const Y0 = -400_000;
const at = (xFt: number, yFt: number) => ({ x: Math.round(X0 + xFt * FT), y: Math.round(Y0 + yFt * FT) });

/** The pool: 24 x 12 ft, its floor 5'-0" below the deck and its water line 6 in. below. */
const POOL = { x0: 6, y0: 8, x1: 30, y1: 20 } as const;
const POOL_FLOOR_FT = 5;
const POOL_FREEBOARD_IN = 6;
/** The pond: an irregular bank round (50, 14) ft, its water line 4 in. below the lawn and 3 ft deep. */
const POND_CENTER = { x: 50, y: 14 } as const;
const POND_RADII_FT = [8.6, 9.4, 8.8, 7.6, 6.9, 6.4, 7.1, 8.2, 8.9, 8.1, 6.8, 6.2, 6.7, 7.8] as const;
const POND_FREEBOARD_IN = 4;
const POND_DEPTH_FT = 3;

function rect(r: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }) {
  return [at(r.x0, r.y0), at(r.x1, r.y0), at(r.x1, r.y1), at(r.x0, r.y1)];
}

function pondOutline() {
  const n = POND_RADII_FT.length;
  return POND_RADII_FT.map((r, i) => {
    const a = (i / n) * Math.PI * 2;
    // Squashed north-south so the pond reads as a kidney rather than a disc.
    return at(POND_CENTER.x + r * Math.cos(a), POND_CENTER.y + r * 0.72 * Math.sin(a));
  });
}

export function showcaseWaterFeatures(): readonly Command[] {
  const ids: string[] = [];
  const slab = (elementId: string, classId: CivilClassId, outline: readonly { x: number; y: number }[], topFt: number, thicknessMm: number, material: string, mark: string, holes?: readonly (readonly { x: number; y: number }[])[]): Command => {
    ids.push(elementId);
    return {
      type: "create_element", elementId, classId, kind: "slab", levelId: "L1",
      placement: { kind: "area", outline: [...outline], ...(holes ? { holes: holes.map((h) => [...h]) } : {}) },
      baseOffsetMm: Math.round(topFt * FT),
      size: { thicknessMm: Math.round(thicknessMm) },
      values: { mark, "material.id": material },
    };
  };
  const basinWall = (elementId: string, a: readonly [number, number], b: readonly [number, number]): Command => {
    ids.push(elementId);
    return {
      type: "create_element", elementId, kind: "wall", levelId: "L1",
      placement: { kind: "line", start: at(a[0], a[1]), end: at(b[0], b[1]) },
      // From the pool floor up to the deck's underside.
      baseOffsetMm: -Math.round(POOL_FLOOR_FT * FT),
      size: { heightMm: Math.round(POOL_FLOOR_FT * FT - 6 * IN), thicknessMm: Math.round(8 * IN) },
      values: { "material.id": "architecture.ceramic_tile" },
    };
  };
  // Basin walls stand outside the water, their inner face on the pool's edge.
  const o = 4 / 12;
  const pond = pondOutline();
  const cmds: Command[] = [
    { type: "create_group", groupId: WATER_FEATURES_GROUP, name: "A-1095 Water Features", description: "A pool and a pond built as a basin floor with a water slab at the water line, shown only on A-1095.", defaultVisibility: "hide" },
    slab("a1095-deck", CIVIL_CLASS.siteSurface, rect({ x0: 0, y0: 0, x1: 36, y1: 28 }), 0, 6 * IN, CIVIL_MATERIAL.concreteSidewalk, "POOL DECK", [rect(POOL)]),
    slab("a1095-pool-floor", CIVIL_CLASS.basinBase, rect(POOL), -POOL_FLOOR_FT, 8 * IN, "architecture.ceramic_tile", "POOL FLOOR"),
    basinWall("a1095-pool-wall-s", [POOL.x0 - o, POOL.y0 - o], [POOL.x1 + o, POOL.y0 - o]),
    basinWall("a1095-pool-wall-e", [POOL.x1 + o, POOL.y0 - o], [POOL.x1 + o, POOL.y1 + o]),
    basinWall("a1095-pool-wall-n", [POOL.x1 + o, POOL.y1 + o], [POOL.x0 - o, POOL.y1 + o]),
    basinWall("a1095-pool-wall-w", [POOL.x0 - o, POOL.y1 + o], [POOL.x0 - o, POOL.y0 - o]),
    // The water: its top is the water line, its depth reaches the floor.
    slab(POOL_WATER, CIVIL_CLASS.waterBody, rect(POOL), -POOL_FREEBOARD_IN / 12, (POOL_FLOOR_FT * 12 - POOL_FREEBOARD_IN) * IN, CIVIL_MATERIAL.waterPool, "POOL WATER"),
    // The lawn is the pond's bank: a thick ground slab with the pond cut out of it.
    slab("a1095-lawn", CIVIL_CLASS.siteSurface, rect({ x0: 36, y0: 0, x1: 64, y1: 28 }), 0, 3.5 * FT, CIVIL_MATERIAL.turfLawn, "LAWN", [pond]),
    slab("a1095-pond-bottom", CIVIL_CLASS.basinBase, pond, -(POND_FREEBOARD_IN / 12 + POND_DEPTH_FT), 6 * IN, CIVIL_MATERIAL.crushedStone, "POND BOTTOM"),
    slab(POND_WATER, CIVIL_CLASS.waterBody, pond, -POND_FREEBOARD_IN / 12, POND_DEPTH_FT * FT, CIVIL_MATERIAL.waterPond, "POND WATER"),
  ];
  const show = { [WATER_FEATURES_GROUP]: "show" as const };
  // The Civil bodies are the subjects of these architectural views, not a
  // background reference. Keep their outlines and surface symbols legible.
  const categoryOverrides = {
    [CIVIL_CLASS.waterBody]: { halftone: false },
    [CIVIL_CLASS.basinBase]: { halftone: false },
    [CIVIL_CLASS.siteSurface]: { halftone: false },
  };
  return [
    ...cmds,
    { type: "assign_elements_to_group", groupId: WATER_FEATURES_GROUP, ids },
    {
      type: "create_view", viewId: WATER_FEATURES_PLAN, name: "Pool and pond plan", viewType: "floor_plan",
      crop: { min: at(-2, -2), max: at(66, 30) },
      props: { level: "Level 1", discipline: "architecture", scale: 96, viewBottomMm: -Math.round(6 * FT), groupDisplay: show, categoryOverrides },
    },
    {
      type: "create_view", viewId: WATER_FEATURES_SECTION, name: "Section through the pool and pond", viewType: "section",
      crop: { min: { x: 0, y: -Math.round(6.5 * FT) }, max: { x: Math.round(64 * FT), y: Math.round(1.5 * FT) } },
      props: {
        scale: 96, discipline: "architecture", groupDisplay: show, categoryOverrides,
        // West to east through the pool and the pond's middle, looking north.
        section: { start: at(-2, 14), end: at(66, 14), depthMm: Math.round(1 * FT), direction: 1, referencingViewId: WATER_FEATURES_PLAN, showInDisciplines: ["architecture"] },
      },
    },
    {
      type: "create_3d_view", viewId: WATER_FEATURES_3D, name: "A-1095 Pool and pond — realistic", projection: "perspective",
      camera: {
        eye: { x: Math.round(X0 + 10 * FT), y: Math.round(Y0 - 24 * FT), z: Math.round(22 * FT) },
        target: { x: Math.round(X0 + 34 * FT), y: Math.round(Y0 + 14 * FT), z: -Math.round(2 * FT) },
        up: { x: 0, y: 0, z: 1 }, fovDeg: 50, orthoHeightMm: Math.round(40 * FT),
      },
      // Frame the water features and their full below-grade depth independently of the rest of the campus.
      cropBox: {
        center: { x: Math.round(X0 + 32 * FT), y: Math.round(Y0 + 14 * FT), z: -Math.round(2 * FT) },
        halfSize: { x: Math.round(36 * FT), y: Math.round(18 * FT), z: Math.round(6 * FT) },
        rotationDeg: 0,
      },
      showCropBox: false,
    },
    {
      type: "set_view_properties", viewId: WATER_FEATURES_3D,
      props: { discipline: "architecture", visualStyle: "realistic", detailLevel: "fine", groupDisplay: show, categoryOverrides,
        atmosphere: { lightingPreset: "afternoon", hdriMode: "auto", exposureOffset: 0 } },
    },
  ];
}

/** The sheet: the plan, the section and how the two bodies of water are built. */
export function showcaseWaterFeaturesSheet(): readonly Command[] {
  return [
    {
      type: "create_sheet", sheetId: WATER_FEATURES_SHEET, number: "A-1095", name: "WATER FEATURES", discipline: "architecture",
      group: "Architectural", sortOrder: 1095, titleBlock: "ansi_b_mutinybim",
    },
    {
      type: "create_text_note", itemId: "note-a1095-water", ownerId: WATER_FEATURES_SHEET, at: { x: 242, y: 30 },
      width: 90, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "WATER AS A MATERIAL", bold: true }] },
        { runs: [{ text: "Each body is a basin floor with a slab of water over it whose top is the water line. Water materials draw the water symbol in plan and are clear in realistic 3D views." }] },
        { runs: [{ text: `POOL: tiled floor ${POOL_FLOOR_FT}'-0" below the deck, tiled basin walls, civil.water_pool ${POOL_FREEBOARD_IN} in. below the deck.` }] },
        { runs: [{ text: `POND: gravel bottom, civil.water_pond ${POND_FREEBOARD_IN} in. below the lawn, ${POND_DEPTH_FT}'-0" deep. The lawn's edge is the bank.` }] },
        { runs: [{ text: "Also: civil.water_fountain (agitated) and civil.water_retention (turbid). Script: water-features example; rendering.materials({ pattern: \"water\" })." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-a1095-plan", sheetId: WATER_FEATURES_SHEET, viewId: WATER_FEATURES_PLAN, center: { x: 127, y: 84 }, scale: 96, title: "none" },
    { type: "place_viewport", viewportId: "vp-a1095-section", sheetId: WATER_FEATURES_SHEET, viewId: WATER_FEATURES_SECTION, center: { x: 127, y: 166 }, scale: 96, title: "none" },
  ];
}
