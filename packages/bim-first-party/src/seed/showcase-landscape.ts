// SPDX-License-Identifier: Apache-2.0
import type { Command, ParamValue } from "@permitzip/bim-kernel";
import { CIVIL_CLASS, CIVIL_MATERIAL, LANDSCAPE_PART_TYPE_ID, landscapePartType, type CivilClassId, type LandscapePartTypeKey } from "@permitzip/bim-pack-civil";

/**
 * A-1102: the landscape library on an amenity deck at dusk. A pool in a
 * concrete deck, a planted bed of groundcover with four palms (royal, sabal,
 * foxtail, date), a clipped hedge, ornamental grasses and a tropical shrub;
 * sling chaises, an open and a closed market umbrella, a cabana and a fire
 * pit with its bench; a standing and a seated figure for scale; uplights at
 * the palms, string lights over the fire pit and a light in the pool wall.
 *
 * Every part is a Civil built-in type (`builtin:civil-*@1`) placed at its
 * real size, and the lights glow by their materials' emissive colour in the
 * saved dusk view. Its elements sit in a group shown only here.
 */
const FT = 304.8;
const IN = 25.4;
export const LANDSCAPE_GROUP = "group-a1102-landscape";
export const LANDSCAPE_PLAN = "view-a1102-landscape-plan";
export const LANDSCAPE_3D = "view-a1102-landscape-3d";
export const LANDSCAPE_SHEET = "sheet-a1102-landscape";
export const LANDSCAPE_POOL_LIGHT = "a1102-pool-light";
export const LANDSCAPE_GROUNDCOVER = "a1102-groundcover";

// Clear of the campus and of every other witness.
const X0 = 560_000;
const Y0 = -460_000;
const at = (xFt: number, yFt: number) => ({ x: Math.round(X0 + xFt * FT), y: Math.round(Y0 + yFt * FT) });

/** The pool: 20 x 12 ft, its floor 5'-0" below the deck and its water line 6 in. below. */
const POOL = { x0: 6, y0: 10, x1: 26, y1: 22 } as const;
const POOL_FLOOR_FT = 5;
const POOL_FREEBOARD_IN = 6;
/** The planted bed east of the deck: groundcover with the palms in it. */
const BED = { x0: 44, y0: 0, x1: 86, y1: 38 } as const;

function rect(r: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }) {
  return [at(r.x0, r.y0), at(r.x1, r.y0), at(r.x1, r.y1), at(r.x0, r.y1)];
}

/** Each placed part: the built-in type, where, which way, its mark and the values it overrides. */
interface Placement {
  readonly id: string;
  readonly key: LandscapePartTypeKey;
  readonly at: readonly [number, number];
  readonly rotationDeg?: number;
  readonly offsetMm?: number;
  readonly mark: string;
  readonly values?: Readonly<Record<string, ParamValue>>;
}

export const LANDSCAPE_PLACEMENTS: readonly Placement[] = [
  // The palms in the bed, each with its trunk height.
  { id: "a1102-royal-palm", key: "royalPalm", at: [52, 8], mark: "RP-1", values: { trunk_height: Math.round(22 * FT) } },
  { id: "a1102-sabal-palm", key: "sabalPalm", at: [76, 2], mark: "SP-1", values: { trunk_height: Math.round(14 * FT) } },
  { id: "a1102-foxtail-palm", key: "foxtailPalm", at: [50, 30], mark: "FP-1", values: { trunk_height: Math.round(12 * FT) } },
  { id: "a1102-date-palm", key: "datePalm", at: [72, 24], mark: "DP-1", values: { trunk_height: Math.round(16 * FT) } },
  // Shrubs: a hedge along the north edge, grasses at the corners, a tropical shrub by the fire pit.
  { id: "a1102-hedge", key: "clippedHedge", at: [22, 33], mark: "HG-1", values: { length: Math.round(40 * FT), width: Math.round(2 * FT), plant_height: Math.round(3.5 * FT) } },
  { id: "a1102-grass-w", key: "ornamentalGrass", at: [2, 30], mark: "OG-1" },
  { id: "a1102-grass-e", key: "ornamentalGrass", at: [42, 30], mark: "OG-1" },
  { id: "a1102-tropical", key: "tropicalShrub", at: [42, 2], mark: "TS-1" },
  // Amenities on the deck.
  { id: "a1102-chaise-1", key: "chaiseLounge", at: [9, 5], rotationDeg: -90, mark: "CH-1" },
  { id: "a1102-chaise-2", key: "chaiseLounge", at: [13, 5], rotationDeg: -90, mark: "CH-1" },
  { id: "a1102-chaise-3", key: "chaiseLounge", at: [17, 5], rotationDeg: -90, mark: "CH-1" },
  { id: "a1102-umbrella-open", key: "marketUmbrella", at: [22, 5], mark: "UM-1", values: { open: true } },
  { id: "a1102-umbrella-closed", key: "marketUmbrella", at: [3, 25], mark: "UM-1", values: { open: false } },
  { id: "a1102-cabana", key: "cabana", at: [35, 26], mark: "CB-1" },
  { id: "a1102-fire-pit", key: "firePit", at: [35, 9], mark: "FP-A" },
  // People for scale: one on the deck, one on the fire pit's bench facing the fire.
  { id: "a1102-figure-standing", key: "standingFigure", at: [28, 17], rotationDeg: 90, mark: "" },
  { id: "a1102-figure-seated", key: "seatedFigure", at: [35, 16.5], mark: "" },
  // Lights: an uplight at each palm, warm 2700K and 3000K by turns, and string lights over the fire pit.
  { id: "a1102-uplight-1", key: "uplight2700k", at: [50.5, 8], rotationDeg: 0, mark: "UL-1" },
  { id: "a1102-uplight-2", key: "uplight3000k", at: [74.5, 2], rotationDeg: 0, mark: "UL-2" },
  { id: "a1102-uplight-3", key: "uplight2700k", at: [48.5, 30], rotationDeg: 0, mark: "UL-1" },
  { id: "a1102-uplight-4", key: "uplight3000k", at: [70.5, 24], rotationDeg: 0, mark: "UL-2" },
  { id: "a1102-string-lights", key: "stringLights", at: [35, 9], mark: "SL-1", values: { span: Math.round(20 * FT), hang_height: Math.round(9 * FT), sag: Math.round(12 * IN) } },
];

export function showcaseLandscape(): readonly Command[] {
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
      baseOffsetMm: -Math.round(POOL_FLOOR_FT * FT),
      size: { heightMm: Math.round(POOL_FLOOR_FT * FT - 6 * IN), thicknessMm: Math.round(8 * IN) },
      values: { "material.id": "architecture.ceramic_tile" },
    };
  };
  const o = 4 / 12;
  const pinned = new Set<string>();
  const place = (p: Placement): Command => {
    ids.push(p.id);
    const typeId = LANDSCAPE_PART_TYPE_ID[p.key];
    const first = !pinned.has(typeId);
    pinned.add(typeId);
    return {
      type: "place_part", partId: p.id, typeId, ...(first ? { partType: landscapePartType(p.key) } : {}),
      levelId: "L1", position: at(p.at[0], p.at[1]), offsetMm: p.offsetMm ?? 0, rotationDeg: p.rotationDeg ?? 0, mark: p.mark,
      ...(p.values ? { values: p.values } : {}),
    };
  };
  const northWall = "a1102-pool-wall-n";
  const cmds: Command[] = [
    { type: "create_group", groupId: LANDSCAPE_GROUP, name: "A-1102 Landscape Library", description: "An amenity deck built from the Civil landscape library: palms, shrubs, groundcover, loungers, umbrellas, a cabana, a fire pit, scale figures and emissive site lights, shown only on A-1102.", defaultVisibility: "hide" },
    slab("a1102-deck", CIVIL_CLASS.siteSurface, rect({ x0: 0, y0: 0, x1: 44, y1: 32 }), 0, 6 * IN, CIVIL_MATERIAL.concreteSidewalk, "AMENITY DECK", [rect(POOL)]),
    slab("a1102-pool-floor", CIVIL_CLASS.basinBase, rect(POOL), -POOL_FLOOR_FT, 8 * IN, "architecture.ceramic_tile", "POOL FLOOR"),
    basinWall("a1102-pool-wall-s", [POOL.x0 - o, POOL.y0 - o], [POOL.x1 + o, POOL.y0 - o]),
    basinWall("a1102-pool-wall-e", [POOL.x1 + o, POOL.y0 - o], [POOL.x1 + o, POOL.y1 + o]),
    basinWall(northWall, [POOL.x1 + o, POOL.y1 + o], [POOL.x0 - o, POOL.y1 + o]),
    basinWall("a1102-pool-wall-w", [POOL.x0 - o, POOL.y1 + o], [POOL.x0 - o, POOL.y0 - o]),
    slab("a1102-pool-water", CIVIL_CLASS.waterBody, rect(POOL), -POOL_FREEBOARD_IN / 12, (POOL_FLOOR_FT * 12 - POOL_FREEBOARD_IN) * IN, CIVIL_MATERIAL.waterPool, "POOL WATER"),
    // Groundcover is an area fill: a planted site surface 6 in. deep, its top at grade.
    slab(LANDSCAPE_GROUNDCOVER, CIVIL_CLASS.siteSurface, rect(BED), 0, 6 * IN, CIVIL_MATERIAL.groundcover, "GC · Asiatic jasmine"),
    ...LANDSCAPE_PLACEMENTS.map(place),
  ];
  // The pool light: flush on the north basin wall's pool face, 2 ft below the deck.
  ids.push(LANDSCAPE_POOL_LIGHT);
  cmds.push({
    type: "place_part", partId: LANDSCAPE_POOL_LIGHT, typeId: LANDSCAPE_PART_TYPE_ID.poolLight, partType: landscapePartType("poolLight"),
    levelId: "L1", position: at(16, POOL.y1), offsetMm: -Math.round(24 * IN), mark: "PL-1",
    // Wall drawn east to west: its left face (+1) is the pool side.
    host: { kind: "wall_face", elementId: northWall, stationMm: Math.round((POOL.x1 + o - 16) * FT), side: 1 },
  });
  const show = { [LANDSCAPE_GROUP]: "show" as const };
  const categoryOverrides = {
    [CIVIL_CLASS.waterBody]: { halftone: false },
    [CIVIL_CLASS.basinBase]: { halftone: false },
    [CIVIL_CLASS.siteSurface]: { halftone: false },
  };
  return [
    ...cmds,
    { type: "assign_elements_to_group", groupId: LANDSCAPE_GROUP, ids },
    {
      type: "create_view", viewId: LANDSCAPE_PLAN, name: "Amenity deck landscape plan", viewType: "floor_plan",
      // The sabal at y = 2 ft spreads beyond the south edge of the bed.
      crop: { min: at(-2, -9), max: at(88, 41) },
      props: { level: "Level 1", discipline: "architecture", scale: 128, viewBottomMm: -Math.round(6 * FT), groupDisplay: show, categoryOverrides },
    },
    {
      type: "create_3d_view", viewId: LANDSCAPE_3D, name: "A-1102 Amenity deck at dusk — realistic", projection: "perspective",
      camera: {
        eye: { x: Math.round(X0 + 18 * FT), y: Math.round(Y0 - 46 * FT), z: Math.round(30 * FT) },
        target: { x: Math.round(X0 + 46 * FT), y: Math.round(Y0 + 18 * FT), z: Math.round(6 * FT) },
        up: { x: 0, y: 0, z: 1 }, fovDeg: 55, orthoHeightMm: Math.round(50 * FT),
      },
      cropBox: {
        center: { x: Math.round(X0 + 43 * FT), y: Math.round(Y0 + 16 * FT), z: Math.round(15 * FT) },
        halfSize: { x: Math.round(46 * FT), y: Math.round(26 * FT), z: Math.round(21 * FT) },
        rotationDeg: 0,
      },
      showCropBox: false,
    },
    {
      type: "set_view_properties", viewId: LANDSCAPE_3D,
      props: { discipline: "architecture", visualStyle: "realistic", detailLevel: "fine", groupDisplay: show, categoryOverrides,
        atmosphere: { lightingPreset: "dusk", hdriMode: "auto", exposureOffset: 0 } },
    },
  ];
}

/** The sheet: the plan, the dusk view and a key to the library. */
export function showcaseLandscapeSheet(): readonly Command[] {
  return [
    {
      type: "create_sheet", sheetId: LANDSCAPE_SHEET, number: "A-1102", name: "LANDSCAPE LIBRARY", discipline: "architecture",
      group: "Architectural", sortOrder: 1102, titleBlock: "ansi_b_mutinybim",
    },
    {
      type: "create_text_note", itemId: "note-a1102-landscape", ownerId: LANDSCAPE_SHEET, at: { x: 242, y: 30 },
      width: 90, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "LANDSCAPE LIBRARY", bold: true }] },
        { runs: [{ text: "Every plant, amenity, figure and light is a Civil built-in type at real size, with its own plan symbol. Palms take a trunk height; the umbrella opens and closes." }] },
        { runs: [{ text: "PALMS: royal RP-1, sabal SP-1, foxtail FP-1, date DP-1. SHRUBS: clipped hedge HG-1, ornamental grass OG-1, tropical TS-1. GROUNDCOVER: civil.groundcover area fill." }] },
        { runs: [{ text: "AMENITIES: chaise CH-1, market umbrella UM-1 (open and closed), cabana CB-1, fire pit with bench FP-A. Standing and seated figures for scale." }] },
        { runs: [{ text: "LIGHTS (emissive materials): uplights 2700K UL-1 and 3000K UL-2, string lights SL-1, pool light PL-1, fire glow. They glow in the dusk view; they are not photometric fixtures." }] },
        { runs: [{ text: "Script: landscape-amenity-deck example; civil.plant, civil.groundcover, civil.amenity, civil.scaleFigure, civil.siteLight; rendering.materials({ emissive: true })." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-a1102-plan", sheetId: LANDSCAPE_SHEET, viewId: LANDSCAPE_PLAN, center: { x: 127, y: 80 }, scale: 128, title: "none" },
    { type: "place_viewport", viewportId: "vp-a1102-3d", sheetId: LANDSCAPE_SHEET, viewId: LANDSCAPE_3D, center: { x: 127, y: 196 }, scale: 256, title: "none" },
  ];
}
