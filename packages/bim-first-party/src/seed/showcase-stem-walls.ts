// SPDX-License-Identifier: Apache-2.0
import type { Command } from "@permitzip/bim-kernel";

/**
 * S-531: concrete stem walls on continuous footings.
 *
 * A 24 ft by 16 ft perimeter of four 24 in wide continuous footings, 12 in thick, their tops 8 in below Level 1, with a
 * 10 in concrete stem wall 36 in high on each, centered. The footings run past the corners; the
 * walls meet at one shared corner point each, so the wall engine joins them. Beside it, one 10 ft footing with a stem wall
 * flush with its north edge (face alignment) and one that is fixed where it is, to show the other two options.
 *
 * The walls are the ordinary wall (plan, section, 3D, joins, quantities, IFC) with a structural class, bound to the
 * footing top: raise a footing and its wall's base follows. No f'c and no reinforcement note are entered, because
 * those belong to the engineer. Synthetic, in its own group, shown only on S-531.
 */
const FT = 304.8;
const IN = 25.4;
const X0 = 360_000;
const Y0 = 620_000;
const at = (x: number, y: number) => ({ x: X0 + x * FT, y: Y0 + y * FT });

export const STEM_WALLS_GROUP = "group-s531-stem-walls";
export const STEM_WALLS_SHEET = "sheet-s531";
export const STEM_WALLS_VIEWS = { plan: "view-s531-plan", section: "view-s531-section", threeD: "view-s531-3d" } as const;

/** Footing top below Level 1 and the sizes the wall is drawn with (everything here is a demonstration value, not a recommendation). */
export const STEM_WALLS_TOP_OFFSET_MM = -8 * IN;
const FOOTING_WIDTH = 24 * IN;
const FOOTING_THICKNESS = 12 * IN;
const WALL_THICKNESS = 10 * IN;
/** SW6 sits this far north of its footing's centerline (any distance that keeps the wall over the footing). */
export const STEM_WALLS_OFFSET_MM = 3 * IN;
const OFFSET_MM = STEM_WALLS_OFFSET_MM;
const WALL_HEIGHT = 36 * IN;

/** Perimeter footings: every one runs past both corners of its wall (east and west strips butt to the two through strips so each corner is counted once). */
export const STEM_WALLS_FOOTINGS = [
  { id: "s531-fs", mark: "CF1", center: [12, 0], length: 26, rotationDeg: 0 },
  { id: "s531-fe", mark: "CF2", center: [24, 8], length: 18, rotationDeg: 90 },
  { id: "s531-fn", mark: "CF3", center: [12, 16], length: 26, rotationDeg: 0 },
  { id: "s531-fw", mark: "CF4", center: [0, 8], length: 18, rotationDeg: 90 },
  { id: "s531-fa", mark: "CF5", center: [36, 4], length: 10, rotationDeg: 0 },
  { id: "s531-fx", mark: "CF6", center: [36, 12], length: 10, rotationDeg: 0 },
] as const;

/** The perimeter's four wall centerlines, in order, ending at each other's start. */
const RING: readonly (readonly [readonly [number, number], readonly [number, number]])[] = [
  [[0, 0], [24, 0]],
  [[24, 0], [24, 16]],
  [[24, 16], [0, 16]],
  [[0, 16], [0, 0]],
];

const footing = (f: (typeof STEM_WALLS_FOOTINGS)[number]): Command =>
  ({
    type: "create_element",
    elementId: f.id,
    levelId: "L1",
    kind: "component",
    category: "footing",
    classId: "struct.footing",
    placement: { kind: "point", position: at(f.center[0], f.center[1]), rotationDeg: f.rotationDeg },
    baseOffsetMm: STEM_WALLS_TOP_OFFSET_MM,
    size: { widthMm: f.length * FT, depthMm: FOOTING_WIDTH },
    values: { ...(f.rotationDeg === 90 ? { "struct.footing_butts_to": JSON.stringify({ pads: ["s531-fs", "s531-fn"], tolMm: 0 }) } : {}), mark: f.mark, "material.id": "architecture.concrete_slab", "struct.footing_thickness_mm": FOOTING_THICKNESS },
  }) as Command;

const wall = (id: string, footingId: string, start: { x: number; y: number }, end: { x: number; y: number }, mark: string, mode: "associative" | "fixed", alignment: "center" | "left" | "offset", offsetMm?: number): Command =>
  ({
    type: "create_element",
    elementId: id,
    levelId: "L1",
    kind: "wall",
    classId: "struct.stem_wall",
    placement: { kind: "line", start, end },
    size: { thicknessMm: WALL_THICKNESS, heightMm: WALL_HEIGHT },
    values: {
      "material.id": "architecture.concrete",
      "struct.wall_mark": mark,
      "struct.wall_support_id": footingId,
      "struct.wall_support_mode": mode,
      "struct.wall_alignment": alignment,
      ...(offsetMm !== undefined ? { "struct.wall_offset_mm": offsetMm } : {}),
    },
    ...(mode === "associative" ? { baseSurface: { to: "floor", elementId: footingId, face: "top" } } : { baseOffsetMm: STEM_WALLS_TOP_OFFSET_MM }),
  }) as Command;

export const STEM_WALLS_RING_IDS = ["s531-sw-1", "s531-sw-2", "s531-sw-3", "s531-sw-4"] as const;
export const STEM_WALLS_EXTRA_IDS = ["s531-sw-5", "s531-sw-6"] as const;

export function showcaseStemWalls(): readonly Command[] {
  const ringFootings = ["s531-fs", "s531-fe", "s531-fn", "s531-fw"];
  // A left-aligned wall has its left face (looking along the wall, toward +x) on the footing's north edge: its centerline is this far north of the footing's.
  const shift = FOOTING_WIDTH / 2 - WALL_THICKNESS / 2;
  const all = [...STEM_WALLS_RING_IDS, ...STEM_WALLS_EXTRA_IDS];
  const planView: Command = {
    type: "create_view",
    viewId: STEM_WALLS_VIEWS.plan,
    name: "Stem walls on continuous footings, plan",
    viewType: "floor_plan",
    crop: { min: at(-4, -4), max: at(44, 20) },
    props: { level: "Level 1", scale: 48, discipline: "structure", groupDisplay: { [STEM_WALLS_GROUP]: "show" } },
  } as Command;
  return [
    ...STEM_WALLS_FOOTINGS.map(footing),
    ...RING.map(([a, b], i) => wall(STEM_WALLS_RING_IDS[i] ?? "", ringFootings[i] ?? "", at(a[0], a[1]), at(b[0], b[1]), `SW${i + 1}`, "associative", "center")),
    // Face alignment: the wall's north face is flush with the footing's north edge.
    wall("s531-sw-5", "s531-fa", at(31, 4 + shift / FT), at(41, 4 + shift / FT), "SW5", "associative", "left"),
    // Fixed, and off-center by a distance of the engineer's choosing: 3 in north of the footing's centerline.
    wall("s531-sw-6", "s531-fx", at(31, 12 + OFFSET_MM / FT), at(41, 12 + OFFSET_MM / FT), "SW6", "fixed", "offset", OFFSET_MM),
    { type: "create_group", groupId: STEM_WALLS_GROUP, name: "S-531 Stem walls", description: "Synthetic footings and stem walls shown only on S-531.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids: [...STEM_WALLS_FOOTINGS.map((f) => f.id), ...all], groupId: STEM_WALLS_GROUP },
    planView,
    {
      type: "create_view",
      viewId: STEM_WALLS_VIEWS.section,
      name: "Section through the east and west footings and walls",
      viewType: "section",
      // Along the 32 ft section line, and up in elevation from -3 ft to 5 ft.
      crop: { min: { x: 0, y: -3 * FT }, max: { x: 32 * FT, y: 5 * FT } },
      props: { scale: 48, discipline: "structure", groupDisplay: { [STEM_WALLS_GROUP]: "show" }, section: { start: at(-4, 8), end: at(28, 8), depthMm: 1 * FT, direction: 1, referencingViewId: STEM_WALLS_VIEWS.plan, showInDisciplines: ["structure"] } },
    } as Command,
    {
      type: "create_view",
      viewId: STEM_WALLS_VIEWS.threeD,
      name: "Stem walls, 3D",
      viewType: "three_d",
      crop: { min: at(-4, -4), max: at(28, 20) },
      props: { scale: 36, groupDisplay: { [STEM_WALLS_GROUP]: "show" } },
    } as Command,
    { type: "set_3d_crop_box", viewId: STEM_WALLS_VIEWS.threeD, box: { center: { ...at(12, 8), z: 0 }, halfSize: { x: 16 * FT, y: 12 * FT, z: 4 * FT }, rotationDeg: 0 } },
    { type: "create_sheet", sheetId: STEM_WALLS_SHEET, number: "S-531", name: "CONCRETE STEM WALLS", discipline: "structure", group: "Structural", sortOrder: 375 },
    { type: "place_viewport", viewportId: "vp-s531-plan", sheetId: STEM_WALLS_SHEET, viewId: STEM_WALLS_VIEWS.plan, center: { x: 190, y: 165 } },
    { type: "place_viewport", viewportId: "vp-s531-section", sheetId: STEM_WALLS_SHEET, viewId: STEM_WALLS_VIEWS.section, center: { x: 190, y: 335 } },
    { type: "place_viewport", viewportId: "vp-s531-3d", sheetId: STEM_WALLS_SHEET, viewId: STEM_WALLS_VIEWS.threeD, center: { x: 570, y: 305 } },
    {
      type: "create_text_note",
      itemId: "note-s531-basis",
      ownerId: STEM_WALLS_SHEET,
      at: { x: 44, y: 420 },
      width: 330,
      textSize: 3.4,
      paragraphs: [
        { runs: [{ text: "CONCRETE STEM WALLS", bold: true }] },
        { runs: [{ text: "1. SW1 TO SW5 FOLLOW THEIR FOOTING ELEVATIONS. SW6 IS OFFSET TO THE NORTH AT A FIXED ELEVATION. CHECK ITS BEARING IF THE FOOTING MOVES." }] },
        { runs: [{ text: "2. SW1 TO SW4 ARE CENTERED. THE EAST AND WEST FOOTINGS STOP AT THE NORTH AND SOUTH STRIPS. SW5 IS FLUSH WITH THE NORTH EDGE OF ITS FOOTING." }] },
        { runs: [{ text: "3. F'C AND REINFORCEMENT ARE BLANK. THEY ARE ENTERED BY THE ENGINEER OF RECORD. SYNTHETIC DEMONSTRATION SIZES ONLY." }] },
      ],
    },
  ];
}
