// SPDX-License-Identifier: Apache-2.0
import { levelElevationOf, OPENING_ACCESSORY_PARAM, OPENING_SILL_KEY, type Command, type ModelState, type PartTypeDefinition } from "@permitzip/bim-kernel";

/**
 * A-1101: facade trim at two windows, each drawn as wall-face parts on the
 * outside face of an exterior wall. A stone surround stands 50 mm proud of
 * the face round each window; an install kit (sill pan, sealant joint, frame
 * anchors) sits back from the face inside each window's rough opening.
 *
 * The coordination check reads a part mounted on a face of a wall that is
 * there as held up by that wall, so the surrounds, whose centres fall past
 * the slab's edge outside the wall, are not outside the building. For an accessory
 * mounted on the wall, a window cuts its rough opening through the wall as a
 * plain wall opening does, so kit IK-1 inside W-1's opening meets no wall. Kit IK-2 is 100 mm wider than
 * W-2's opening and runs into its jambs: still a hard clash, and the message
 * says the window is too small for it.
 *
 * Above the windows, an eave bracket row (EB-1) is placed free, not hosted:
 * five brackets bolted to the outside face, projecting outdoors. Hosting it
 * on the face would turn its local +Y into the room. Its body bears on the
 * wall's outside face, so the check reads it as held up by the wall: not
 * outside the building, and touching the face is no clash. Synthetic, far
 * outside the campus.
 */
const X0 = 560_000;
const Y0 = 560_000;
const placed = (x: number, y: number) => ({ x: X0 + x, y: Y0 + y });

/** Each window is 900 x 1200 mm, its sill 900 mm above Level 1, in a 200 mm wall 5 m long; outdoors is south (the wall's side -1). */
const WINDOW = { width: 900, height: 1200, sill: 900 } as const;
const WALL_THICKNESS = 200;
const BAND = 100;
const PROUD = 50;
/** The kits stand this far back from the face, clear of the surround. */
const SETBACK = 30;

export const WINDOW_TRIM_SHEET = "sheet-a1101-window-trim";
export const WINDOW_TRIM_ELEVATION = "view-a1101-window-trim-elev";
export const WINDOW_TRIM_PLAN = "view-a1101-window-trim-plan";
export const WINDOW_TRIM_IDS = {
  slab: "a1101-slab",
  wall: "a1101-facade",
  window1: "a1101-w1",
  window2: "a1101-w2",
  surround1: "a1101-sr-1",
  kit1: "a1101-ik-1",
  surround2: "a1101-sr-2",
  kitTooWide: "a1101-ik-2",
  bracketRow: "a1101-eb-1",
} as const;
const GROUP = "group-a1101-window-trim";
const ALONG = { [WINDOW_TRIM_IDS.window1]: 1500, [WINDOW_TRIM_IDS.window2]: 3500 } as const;
export const WINDOW_TRIM_TYPES = {
  surround: "showcase:a1101-window-surround@1",
  kit: "showcase:a1101-window-kit@1",
  kitTooWide: "showcase:a1101-window-kit-wide@1",
  bracketRow: "showcase:a1101-eave-brackets@1",
} as const;

type Box = readonly [readonly [number, number, number], readonly [number, number, number]];

/** A wall-face part of boxes [centre, size]: x along the face, y out from it, z up from the part's base. */
function faceType(familyName: string, typeName: string, boxes: readonly Box[], hosting: "wall_face" | "free" = "wall_face"): PartTypeDefinition {
  return {
    familyName, typeName, category: "generic", hosting,
    typeParams: [], typeValues: {}, instanceParams: [], connectors: [], tagFields: ["mark"],
    geometry: boxes.map(([c, s]) => ({ kind: "box" as const, center: [c[0], c[1], c[2]] as [number, number, number], size: [s[0], s[1], s[2]] as [number, number, number] })),
    symbol: boxes.map(([c, s]) => ({ kind: "rect" as const, center: [c[0], c[1]] as [number, number], size: [s[0], s[1]] as [number, number] })),
    source: { kind: "builtin", libraryVersion: "showcase" },
  };
}

const { width: w, height: h } = WINDOW;
/** A 100 mm stone band round the window, 50 mm proud of the face; its base 100 mm below the sill. */
const SURROUND = faceType("Stone window surround", "100 mm band, 50 mm proud", [
  [[0, PROUD / 2, BAND / 2], [w + 2 * BAND, PROUD, BAND]],
  [[0, PROUD / 2, h + 1.5 * BAND], [w + 2 * BAND, PROUD, BAND]],
  [[-(w + BAND) / 2, PROUD / 2, BAND + h / 2], [BAND, PROUD, h]],
  [[(w + BAND) / 2, PROUD / 2, BAND + h / 2], [BAND, PROUD, h]],
]);
/** Sill pan on the rough sill, a sealant joint and an anchor in each jamb; its base on the sill. */
const kit = (width: number): PartTypeDefinition => ({
  ...faceType("Window install kit", `Sill pan, sealant and anchors, ${width} mm`, [
    [[0, -SETBACK - 75, 5], [width, 150, 10]],
    [[0, -SETBACK - 10, h / 2], [width, 20, 20]],
    [[-(width / 2 - 20), -100, h / 2], [40, 60, 80]],
    [[width / 2 - 20, -100, h / 2], [40, 60, 80]],
  ]),
  typeParams: [OPENING_ACCESSORY_PARAM],
  typeValues: { [OPENING_ACCESSORY_PARAM.name]: true },
});

/** The eave bracket row: 150 mm wide, 300 mm out from the face and 250 mm tall, every 1 m; base 2.5 m up, under the wall's 3 m top. */
const BRACKET = { width: 150, out: 300, height: 250, base: 2500, along: [500, 1500, 2500, 3500, 4500] } as const;
const BRACKET_ROW = faceType(
  "Eave bracket row", "Five brackets, 300 mm projection",
  BRACKET.along.map((x): Box => [[x - 2500, BRACKET.out / 2, BRACKET.height / 2], [BRACKET.width, BRACKET.out, BRACKET.height]]),
  "free",
);

/** The slab, the facade, its two windows, the four trim parts and the eave bracket row. */
export function showcaseWindowTrim(): readonly Command[] {
  const window = (elementId: string, mark: string): Command => ({
    type: "create_hosted", elementId, kind: "opening", openingType: "window", mark, hostId: WINDOW_TRIM_IDS.wall,
    s: ALONG[elementId as keyof typeof ALONG], side: 1, size: { widthMm: w, heightMm: h }, values: { [OPENING_SILL_KEY]: WINDOW.sill },
  });
  const onFace = (partId: string, at: keyof typeof ALONG, typeId: string, partType: PartTypeDefinition | undefined, offsetMm: number, mark: string): Command => ({
    type: "place_part", partId, typeId, ...(partType ? { partType } : {}), levelId: "L1", position: placed(ALONG[at], 0), offsetMm, mark, discipline: "architecture",
    host: { kind: "wall_face", elementId: WINDOW_TRIM_IDS.wall, stationMm: ALONG[at], side: -1 },
  });
  const half = WALL_THICKNESS / 2;
  return [
    // The room's floor runs to the facade's outside face; the room is north of it.
    {
      type: "create_element", elementId: WINDOW_TRIM_IDS.slab, kind: "slab", levelId: "L1", typeId: "type-slab-concrete",
      placement: { kind: "area", outline: [placed(-half, -half), placed(5000 + half, -half), placed(5000 + half, 3000), placed(-half, 3000)] },
      size: { thicknessMm: 150 },
    },
    {
      type: "create_element", elementId: WINDOW_TRIM_IDS.wall, kind: "wall", levelId: "L1",
      placement: { kind: "line", start: placed(0, 0), end: placed(5000, 0) },
      size: { thicknessMm: WALL_THICKNESS, heightMm: 3000 },
    },
    window(WINDOW_TRIM_IDS.window1, "W-1"),
    window(WINDOW_TRIM_IDS.window2, "W-2"),
    onFace(WINDOW_TRIM_IDS.surround1, WINDOW_TRIM_IDS.window1, WINDOW_TRIM_TYPES.surround, SURROUND, WINDOW.sill - BAND, "SR-1"),
    onFace(WINDOW_TRIM_IDS.kit1, WINDOW_TRIM_IDS.window1, WINDOW_TRIM_TYPES.kit, kit(w - 10), WINDOW.sill, "IK-1"),
    onFace(WINDOW_TRIM_IDS.surround2, WINDOW_TRIM_IDS.window2, WINDOW_TRIM_TYPES.surround, undefined, WINDOW.sill - BAND, "SR-2"),
    onFace(WINDOW_TRIM_IDS.kitTooWide, WINDOW_TRIM_IDS.window2, WINDOW_TRIM_TYPES.kitTooWide, kit(w + 100), WINDOW.sill, "IK-2"),
    // Placed free on the outside face's line, turned to face outdoors (its local +Y south): no host.
    {
      type: "place_part", partId: WINDOW_TRIM_IDS.bracketRow, typeId: WINDOW_TRIM_TYPES.bracketRow, partType: BRACKET_ROW, levelId: "L1",
      position: placed(2500, -half), rotationDeg: 180, offsetMm: BRACKET.base, mark: "EB-1", discipline: "architecture",
    },
  ];
}

/** A-1101's group, elevation, plan, sheet and note. Run after `showcaseWindowTrim`. */
export function showcaseWindowTrimSheet(model: ModelState): readonly Command[] {
  const l1 = levelElevationOf(model.elements, "L1");
  return [
    { type: "create_group", groupId: GROUP, name: "A-1101 Window Trim", description: "Window surrounds and install kits on a facade's outside face; shown only on A-1101.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids: Object.values(WINDOW_TRIM_IDS), groupId: GROUP },
    // Looking north at the facade from outdoors.
    {
      type: "create_view", viewId: WINDOW_TRIM_ELEVATION, name: "Window trim, looking north at the facade", viewType: "elevation",
      crop: { min: { x: 300, y: l1 - 300 }, max: { x: 5700, y: l1 + 3300 } },
      props: {
        scale: 40, discipline: "architecture", groupDisplay: { [GROUP]: "show" },
        section: { start: placed(-500, -1500), end: placed(5500, -1500), depthMm: 2000, direction: 1 },
      },
    },
    {
      type: "create_view", viewId: WINDOW_TRIM_PLAN, name: "Window trim: plan", viewType: "floor_plan",
      crop: { min: placed(-300, -1000), max: placed(5300, 1000) },
      props: { level: "Level 1", scale: 40, discipline: "architecture", showLineCodes: false, groupDisplay: { [GROUP]: "show" } },
    },
    ...[WINDOW_TRIM_IDS.kit1, WINDOW_TRIM_IDS.kitTooWide].map((target, i): Command => ({
      type: "add_drawing_item", itemId: `tag-${target}`, ownerId: WINDOW_TRIM_PLAN, shape: "tag", points: [placed(i === 0 ? 1500 : 3500, 700)],
      tag: { elementId: target, template: "equipment", leader: true },
    })),
    { type: "create_sheet", sheetId: WINDOW_TRIM_SHEET, number: "A-1101", name: "WINDOW TRIM ON WALL FACES", discipline: "architecture", group: "Architectural", sortOrder: 1101, titleBlock: "ansi_b_mutinybim" },
    { type: "place_viewport", viewportId: "vp-a1101-window-trim-elev", sheetId: WINDOW_TRIM_SHEET, viewId: WINDOW_TRIM_ELEVATION, center: { x: 235, y: 85 }, scale: 40, title: "none" },
    { type: "place_viewport", viewportId: "vp-a1101-window-trim-plan", sheetId: WINDOW_TRIM_SHEET, viewId: WINDOW_TRIM_PLAN, center: { x: 235, y: 190 }, scale: 40, title: "none" },
    {
      type: "create_text_note", itemId: "note-a1101-window-trim", ownerId: WINDOW_TRIM_SHEET, at: { x: 22, y: 20 }, width: 120, textSize: 3,
      paragraphs: [
        { runs: [{ text: "SHOWCASE: WINDOW TRIM ON WALL FACES", bold: true }] },
        { runs: [{ text: "Two 900 x 1200 mm windows in a 200 mm facade. Each has a stone surround 50 mm proud of the outside face and an install kit (sill pan, sealant joint, frame anchors) set back in the rough opening. All four are mounted on the outside face (equipment.place with onWall)." }] },
        { runs: [{ text: "READ IT ON THE ELEVATION AND PLAN", bold: true }] },
        { runs: [{ text: "1. SR-1 and SR-2 stand past the slab's edge but are held up by the wall they are mounted on: not outside the building." }] },
        { runs: [{ text: "2. IK-1 is mounted on the wall and sits inside W-1's rough opening, as a declared opening accessory. A duct or a wall sleeve passing through the glass still clashes." }] },
        { runs: [{ text: "3. IK-2 is 100 mm wider than W-2's opening and runs into its jambs: a hard clash, and the message says the window is too small for it." }] },
        { runs: [{ text: "4. EB-1, an eave bracket row, is placed free (not hosted) with its brackets bolted to the outside face. It bears on the wall: not outside the building, and touching the face is no clash. 300 mm off the face it would be outside the building." }] },
        { runs: [{ text: "Run it: checks.clashes(ctx, { types: [\"placement\", \"hard\", \"soft\"] }), or the window-trim-on-wall-face and facade-bracket-placement scripts." }] },
      ],
    },
  ];
}
