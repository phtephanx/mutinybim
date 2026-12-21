// SPDX-License-Identifier: Apache-2.0
import {
  extractLinkedOpenings,
  extractLinkedSpaces,
  extractLinkedWalls,
  type Command,
  type LinkedSurfaceElement,
  type LinkedSurfaceSource,
} from "@permitzip/bim-kernel";

/**
 * G-913: what a script reads from an architect's linked IFC before any room of our own is drawn. The linked file is
 * `scripts/bim/rooms.ifc`, a made-up classroom wing written by `scripts/bim/write-rooms-ifc.mjs`: two L-shaped rooms,
 * a small room in the notch of each, an exterior wall with a window and a partition with a door.
 *
 * A linked file is not part of the model, so the Showcase carries the host's index of it: the same records the hosted
 * reader hands a script for that file, 60 m west and 60 m north of the origin. `ifc-linked-rooms.test.ts` in the web
 * app reads the file and fails when this copy and the reader disagree. The tables are worked from the index by the
 * kernel's own readers, the ones behind `ctx.model.linkedSpaces`, `linkedWalls` and `linkedOpenings`.
 */
const SHEET = "sheet-g913-linked-room-data";
const ROOMS = "view-g913-linked-rooms";
const ENVELOPE = "view-g913-linked-envelope";
export const LINKED_ROOMS_SHOWCASE_SHEET = SHEET;
export const LINKED_ROOMS_SHOWCASE_VIEWS = { rooms: ROOMS, envelope: ENVELOPE } as const;
/** Where the Showcase sets the linked file down, as a link's adjustment is kept: x, y, z in metres and a turn in degrees. */
export const LINKED_ROOMS_SHOWCASE_PLACEMENT = { x: -60, y: 60, z: 0, rotationDeg: 0 } as const;

const ELEMENTS: readonly LinkedSurfaceElement[] = [
  { globalId: "200000000000000000000S", name: "Single Flush:900 x 2100:7000", ifcClass: "IFCDOOR", kind: "door", typeName: "Single Flush 900 x 2100", storey: "Level 1", box: [-56000, 62980, 0, -55100, 63020, 2100], isExternal: false, hostGlobalId: "200000000000000000000H" },
  { globalId: "200000000000000000000t", name: "Single Flush:900 x 2100:7001", ifcClass: "IFCDOOR", kind: "door", typeName: "Single Flush 900 x 2100", storey: "Level 1", box: [-48000, 62980, 0, -47100, 63020, 2100], isExternal: false, hostGlobalId: "200000000000000000000i" },
  { globalId: "200000000000000000000W", name: "Floor:Concrete 200:9000", ifcClass: "IFCSLAB", kind: "slab", storey: "Level 1", box: [-60000, 59700, -200, -54000, 66000, 0] },
  { globalId: "200000000000000000000x", name: "Floor:Concrete 200:9001", ifcClass: "IFCSLAB", kind: "slab", storey: "Level 1", box: [-52000, 59700, -200, -46000, 66000, 0] },
  { globalId: "200000000000000000000E", name: "Basic Wall:Exterior - Brick on Block:1000", ifcClass: "IFCWALL", kind: "wall", typeName: "Exterior - Brick on Block", storey: "Level 1", box: [-60000, 59700, 0, -54000, 60000, 3000], isExternal: true, uValueWPerM2K: 0.35 },
  { globalId: "200000000000000000000H", name: "Basic Wall:Interior - Partition:3000", ifcClass: "IFCWALL", kind: "wall", typeName: "Interior - Partition", storey: "Level 1", box: [-57000, 62950, 0, -54000, 63050, 3000], isExternal: false },
  { globalId: "200000000000000000000f", name: "Basic Wall:Exterior - Brick on Block:1001", ifcClass: "IFCWALL", kind: "wall", typeName: "Exterior - Brick on Block", storey: "Level 1", box: [-52000, 59700, 0, -46000, 60000, 3000], isExternal: true, uValueWPerM2K: 0.35 },
  { globalId: "200000000000000000000i", name: "Basic Wall:Interior - Partition:3001", ifcClass: "IFCWALL", kind: "wall", typeName: "Interior - Partition", storey: "Level 1", box: [-49000, 62950, 0, -46000, 63050, 3000], isExternal: false },
  { globalId: "200000000000000000000M", name: "Fixed:1200 x 1500:5000", ifcClass: "IFCWINDOW", kind: "window", typeName: "Fixed 1200 x 1500", storey: "Level 1", box: [-59000, 59800, 900, -57800, 59900, 2400], isExternal: true, uValueWPerM2K: 1.8, shgc: 0.4, hostGlobalId: "200000000000000000000E" },
  { globalId: "200000000000000000000n", name: "Fixed:1200 x 1500:5001", ifcClass: "IFCWINDOW", kind: "window", typeName: "Fixed 1200 x 1500", storey: "Level 1", box: [-51000, 59800, 900, -49800, 59900, 2400], isExternal: true, uValueWPerM2K: 1.8, shgc: 0.4, hostGlobalId: "200000000000000000000f" },
  { globalId: "2000000000000000000006", name: "Classroom", number: "101", ifcClass: "IFCSPACE", kind: "space", storey: "Level 1", box: [-60000, 60000, 0, -54000, 66000, 3000], isExternal: true, occupancyType: "Education", occupants: 24, footprint: [-54000, 60000, -54000, 63000, -57000, 63000, -57000, 66000, -60000, 66000, -60000, 60000], footprintSource: "mesh" },
  { globalId: "200000000000000000000B", name: "Storage", number: "102", ifcClass: "IFCSPACE", kind: "space", storey: "Level 1", box: [-57000, 63000, 0, -54000, 66000, 3000], isExternal: false, footprint: [-54000, 66000, -57000, 66000, -57000, 63000, -54000, 63000], footprintSource: "mesh" },
  { globalId: "200000000000000000000X", name: "Art Room", number: "103", ifcClass: "IFCSPACE", kind: "space", storey: "Level 1", box: [-52000, 60000, 0, -46000, 66000, 3000], isExternal: true, occupancyType: "Education", occupants: 20, footprint: [-46000, 60000, -46000, 63000, -49000, 63000, -49000, 66000, -52000, 66000, -52000, 60000], footprintSource: "mesh" },
  { globalId: "200000000000000000000c", name: "Kiln Room", number: "104", ifcClass: "IFCSPACE", kind: "space", storey: "Level 1", box: [-49000, 63000, 0, -46000, 66000, 3000], isExternal: false, footprint: [-46000, 66000, -49000, 66000, -49000, 63000, -46000, 63000], footprintSource: "mesh" },
];

/** The host's index of `scripts/bim/rooms.ifc` at the Showcase placement. */
export const LINKED_ROOMS_SHOWCASE_SOURCE: LinkedSurfaceSource = {
  linkId: "showcase-rooms",
  modelId: "showcase-rooms",
  label: "rooms.ifc",
  discipline: "architecture",
  storeys: [{ name: "Level 1", elevationMm: 0 }],
  elements: ELEMENTS,
};

const text = (value: number | undefined, digits: number) => (value === undefined ? "" : value.toFixed(digits));
const yesNo = (value: boolean | undefined) => (value === undefined ? "Not stated" : value ? "Yes" : "No");
const boxAreaM2 = ([x0, y0, , x1, y1]: LinkedSurfaceElement["box"]) => ((x1 - x0) * (y1 - y0)) / 1_000_000;

/** The room table's rows: one linked room each, by number. */
export function showcaseLinkedRoomRows(source: LinkedSurfaceSource = LINKED_ROOMS_SHOWCASE_SOURCE): Record<string, string>[] {
  return [...extractLinkedSpaces([source])]
    .sort((a, b) => (a.number ?? a.name).localeCompare(b.number ?? b.name, "en", { numeric: true }))
    .map((room) => ({
      number: room.number ?? "",
      name: room.name,
      storey: room.storey ?? "",
      area: room.areaM2.toFixed(1),
      boxArea: boxAreaM2(room.box).toFixed(1),
      corners: String(room.polygon.length),
      outline: room.footprintSource,
      occupancy: room.occupancyType ?? "",
      occupants: room.occupants === undefined ? "" : String(room.occupants),
    }));
}

/** The envelope table's rows: every linked wall, window and door with what the file states about it. */
export function showcaseLinkedEnvelopeRows(source: LinkedSurfaceSource = LINKED_ROOMS_SHOWCASE_SOURCE): Record<string, string>[] {
  const walls = extractLinkedWalls([source]);
  const wallName = new Map(walls.map((wall) => [wall.globalId, wall.name]));
  const openings = extractLinkedOpenings([source]);
  return [
    ...walls.map((wall) => ({
      element: "Wall", name: wall.name, type: wall.typeName ?? "", external: yesNo(wall.isExternal),
      uValue: text(wall.uValueWPerM2K, 2), shgc: "", host: "", hostFrom: "",
    })),
    ...openings.map((opening) => ({
      element: opening.openingKind === "window" ? "Window" : opening.openingKind === "door" ? "Door" : "Opening",
      name: opening.name, type: opening.typeName ?? "", external: yesNo(opening.isExternal),
      uValue: text(opening.uValueWPerM2K, 2), shgc: text(opening.shgc, 2),
      host: opening.hostGlobalId ? wallName.get(opening.hostGlobalId) ?? opening.hostGlobalId : "",
      hostFrom: opening.hostSource === "ifc" ? "The file" : opening.hostSource === "geometry" ? "Found in plan" : "",
    })),
  ];
}

const ROOM_COLUMNS = [
  { key: "number", label: "NO." },
  { key: "name", label: "ROOM" },
  { key: "storey", label: "STOREY" },
  { key: "area", label: "AREA OF ITS OUTLINE (M2)" },
  { key: "boxArea", label: "AREA OF ITS BOX (M2)" },
  { key: "corners", label: "CORNERS" },
  { key: "outline", label: "OUTLINE FROM" },
  { key: "occupancy", label: "OCCUPANCY" },
  { key: "occupants", label: "OCCUPANTS" },
];

const ENVELOPE_COLUMNS = [
  { key: "element", label: "ELEMENT" },
  { key: "name", label: "NAME IN THE FILE" },
  { key: "type", label: "TYPE" },
  { key: "external", label: "EXTERNAL" },
  { key: "uValue", label: "U (W/M2.K)" },
  { key: "shgc", label: "SHGC" },
  { key: "host", label: "IN WALL" },
  { key: "hostFrom", label: "WALL FROM" },
];

function table(viewId: string, name: string, columns: readonly { key: string; label: string }[], rows: Record<string, string>[], footerNotes: string[]): Command {
  return {
    type: "create_view", viewId, name, viewType: "schedule",
    props: {
      discipline: "architecture",
      scheduleV2: {
        name,
        source: { kind: "static", columns: columns.map((c) => ({ ...c })), rows },
        columns: columns.map((c) => ({ id: c.key, kind: "field" as const, path: c.key, heading: c.label })),
        filters: [], sort: [], groups: [], grandTotals: false, itemize: true,
        presentation: { kind: "list" },
        display: { textSizeMm: 2.2, emptyText: "—" },
        footerNotes,
      },
    },
  };
}

/** Sheet G-913: the linked file's rooms and envelope as a script reads them. */
export function showcaseLinkedRoomDataSheet(): Command[] {
  return [
    table(ROOMS, "Linked rooms: as the file names and outlines them", ROOM_COLUMNS, showcaseLinkedRoomRows(), [
      "Number is the room's IfcSpace Name and room is its LongName. Area is worked from the room's own outline.",
      "OUTLINE FROM mesh: the room's body projected to plan. hull or bounding_box: a fallback that can count floor outside the room.",
    ]),
    table(ENVELOPE, "Linked walls, windows and doors: what the file states", ENVELOPE_COLUMNS, showcaseLinkedEnvelopeRows(), [
      "EXTERNAL, U and SHGC are the file's own property values. Not stated is not interior, and a blank is not zero.",
      "IN WALL is the wall the file says the opening is cut into, or the wall found round it in plan when the file doesn't say.",
    ]),
    { type: "create_sheet", sheetId: SHEET, number: "G-913", name: "LINKED ROOM DATA", discipline: "general", group: "General", sortOrder: 913, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_text_note", itemId: "note-g913-linked-room-data", ownerId: SHEET, at: { x: 19, y: 21 }, width: 320, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "THE ARCHITECT'S LINKED IFC (ROOMS.IFC), READ BEFORE ANY ROOM OF OUR OWN IS DRAWN.", bold: true }] },
        { runs: [{ text: "Rooms keep their number and name and are measured on their own outline: 101 and 103 are L-shaped, so their boxes count the small room in the notch a second time. Walls, windows and doors keep their name, type and what the file states about the envelope. A script reads the same with ctx.model.linkedSpaces, linkedWalls and linkedOpenings." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-g913-linked-rooms", sheetId: SHEET, viewId: ROOMS, center: { x: 140, y: 75 }, title: "none" },
    { type: "place_viewport", viewportId: "vp-g913-linked-envelope", sheetId: SHEET, viewId: ENVELOPE, center: { x: 155, y: 150 }, title: "none" },
  ];
}
