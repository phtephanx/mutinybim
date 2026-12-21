// SPDX-License-Identifier: Apache-2.0
import { landImport, lengthText, planIfcImport, roomBody, type Command, type ImportPoint, type ImportProduct, type ModelState, type Room } from "@permitzip/bim-kernel";

/**
 * G-916: rooms brought in from an IFC file keep their height and their floor's offset from the storey, as the
 * space's body draws them, and a room drawn with more corners than a room keeps comes in cut to fewer within
 * tolerance, with a note. Three spaces come in through the kernel's own import path, west of the site and clear of
 * every other sheet's demo:
 *
 * - R-IFC-1, a mezzanine office whose floor is 450 mm above Level 1, 2.7 m tall;
 * - R-IFC-2, a sunken lounge 400 mm below Level 1, 3.2 m tall, whose quantity set says 3 m (the body wins; a note
 *   says so);
 * - R-IFC-3, a round reading room drawn with 2,400 corners, more than the 2,000 a room keeps.
 *
 * The sheet's table is read from the landed rooms (`roomBody`, `ifc.roomBody` in a script) and the import's notes.
 */
const SHEET = "sheet-g916-ifc-rooms";
const TABLE = "view-g916-ifc-rooms";
export const IFC_ROOMS_SHOWCASE_SHEET = SHEET;
const SOURCE_KEY = "showcase-ifc-rooms";
const STOREY = "showcase-ifc-rooms-level-1";
/** The rooms' GlobalIds in the file: each lands as `imp.<key>.<GlobalId>`. */
export const IFC_ROOM_IDS = {
  mezzanine: `imp.${SOURCE_KEY}.0rOoMmEzZaNiNe0fFiCe01`,
  sunken: `imp.${SOURCE_KEY}.0rOoMsUnKeNlOuNgE00002`,
  round: `imp.${SOURCE_KEY}.0rOoMrOuNdReAdInG00003`,
} as const;
/** Where the demo sits: well west of the buildings, the site and every other stand-alone demo. */
export const IFC_ROOMS_ORIGIN = { x: -300_000, y: 320_000 } as const;

const pt = (x: number, y: number, z: number): ImportPoint => ({ x, y, z });

/** A space as the IFC reader hands it to the importer: `outline` (plan, mm) pushed up from `z` by `height`. */
function space(globalId: string, number: string, name: string, outline: readonly { x: number; y: number }[], z: number, height: number, statedHeightMm?: number): ImportProduct {
  const base = outline.map((p) => pt(p.x, p.y, z));
  const xs = outline.map((p) => p.x);
  const ys = outline.map((p) => p.y);
  const bounds = { min: pt(Math.min(...xs), Math.min(...ys), z), max: pt(Math.max(...xs), Math.max(...ys), z + height) };
  return {
    sourceId: globalId,
    entity: "IfcSpace",
    predefinedType: "INTERNAL",
    objectType: null,
    name: number,
    longName: name,
    tag: null,
    storeyId: STOREY,
    typeId: null,
    typeName: null,
    hostId: null,
    groupIds: [],
    geometry: { extrusions: [{ base, along: pt(0, 0, height) }], bounds, unread: null },
    placement: { origin: pt(outline[0]!.x, outline[0]!.y, z), xAxis: pt(1, 0, 0), zAxis: pt(0, 0, 1), bounds },
    properties: {},
    ...(statedHeightMm !== undefined ? { keptSets: [{ name: "Qto_SpaceBaseQuantities", kind: "quantities" as const, properties: [{ name: "Height", value: { kind: "quantity" as const, quantity: "length" as const, value: statedHeightMm, unit: "mm" } }] }] } : {}),
    overall: { width: null, height: null },
    material: null,
    ports: [],
  };
}

const rect = (x: number, y: number, w: number, d: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + d }, { x, y: y + d }];

function spaces(): ImportProduct[] {
  const { x, y } = IFC_ROOMS_ORIGIN;
  const r = 3000;
  const circle = Array.from({ length: 2400 }, (_, i) => ({ x: x + 17_000 + r * Math.cos((2 * Math.PI * i) / 2400), y: y + 3000 + r * Math.sin((2 * Math.PI * i) / 2400) }));
  return [
    space("0rOoMmEzZaNiNe0fFiCe01", "R-IFC-1", "Mezzanine office", rect(x, y, 4000, 6000), 450, 2700, 2700),
    space("0rOoMsUnKeNlOuNgE00002", "R-IFC-2", "Sunken lounge", rect(x + 6000, y, 5000, 6000), -400, 3200, 3000),
    space("0rOoMrOuNdReAdInG00003", "R-IFC-3", "Round reading room", circle, 0, 3000),
  ];
}

/** The Showcase with the three rooms landed as the importer lands them, and the import's notes about them. */
export function showcaseIfcRooms(model: ModelState): { readonly model: ModelState; readonly notes: readonly string[] } {
  const source = {
    id: "showcase-ifc-rooms", label: "Rooms from another tool", disciplines: ["architecture"],
    storeys: [{ sourceId: STOREY, name: "Level 1", elevationMm: 0 }], groups: [], products: spaces(), unreadable: [],
  };
  const plan = planIfcImport(source, { model, referenceId: "showcase-ifc-rooms", sourceKey: SOURCE_KEY });
  for (const id of Object.values(IFC_ROOM_IDS)) if (!plan.records.some((r) => r.id === id)) throw new Error(`showcase: imported room ${id} didn't convert (${JSON.stringify(plan.report.classes)})`);
  const landed = landImport(model, plan.records);
  if (landed.dropped.length > 0) throw new Error(`showcase: the imported rooms didn't land (${JSON.stringify(landed.dropped)})`);
  return { model: landed.model, notes: plan.report.notes.filter((n) => /^R-IFC-/.test(n)) };
}

/** Sheet G-916: each room's floor offset, height and corners as landed, read from the rooms, and the import's notes. */
export function showcaseIfcRoomsSheet(model: ModelState, notes: readonly string[]): Command[] {
  const rooms = Object.values(IFC_ROOM_IDS).map((id) => model.elements[id]).filter((r): r is Room => r?.kind === "room");
  if (rooms.length === 0) return [];
  const rows = rooms.map((room) => {
    const body = roomBody(room);
    return {
      room: `${room.number} ${room.name}`,
      floor: body.floorOffsetMm === 0 ? "On Level 1" : `${lengthText(Math.abs(body.floorOffsetMm), "metric")} ${body.floorOffsetMm > 0 ? "above" : "below"} Level 1`,
      height: body.heightMm === null ? "Not stated" : lengthText(body.heightMm, "metric"),
      corners: String(room.outline.length),
      area: `${room.areaSqM} m²`,
    };
  });
  const columns = [
    { key: "room", label: "ROOM" },
    { key: "floor", label: "FLOOR, FROM THE FILE" },
    { key: "height", label: "HEIGHT, FROM ITS BODY" },
    { key: "corners", label: "CORNERS KEPT" },
    { key: "area", label: "AREA" },
  ];
  return [
    {
      type: "create_view", viewId: TABLE, name: "Imported rooms: height and floor", viewType: "schedule",
      props: {
        discipline: "architecture",
        scheduleV2: {
          name: "Imported rooms: height and floor",
          source: { kind: "static", columns: columns.map((c) => ({ ...c })), rows },
          columns: columns.map((c) => ({ id: c.key, kind: "field" as const, path: c.key, heading: c.label })),
          filters: [], sort: [], groups: [], grandTotals: false, itemize: true,
          presentation: { kind: "list" },
          display: { textSizeMm: 2.2, emptyText: "—" },
          footerNotes: ["Read from the rooms (ifc.roomBody in a script). An IFC export sweeps each room from its floor to its height."],
        },
      },
    },
    { type: "create_sheet", sheetId: SHEET, number: "G-916", name: "IMPORTED IFC ROOMS", discipline: "general", group: "General", sortOrder: 916, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_text_note", itemId: "note-g916-ifc-rooms", ownerId: SHEET, at: { x: 19, y: 21 }, width: 320, textSize: 2.5,
      paragraphs: [
        { runs: [{ text: "ROOMS FROM AN IFC FILE KEEP THEIR HEIGHT AND THEIR FLOOR'S OFFSET FROM THE STOREY.", bold: true }] },
        { runs: [{ text: "The body sets the height and floor. A stated height differing by more than both 10 mm and 2 % gets a note, except for a lower finish ceiling. Above 2,000 corners per ring, import simplifies the outline only within 10 mm and 2 % of net area. Otherwise the room stays linked." }] },
        ...notes.map((n) => ({ runs: [{ text: `IMPORT NOTE: ${n}` }] })),
      ],
    },
    { type: "place_viewport", viewportId: "vp-g916-ifc-rooms", sheetId: SHEET, viewId: TABLE, center: { x: 160, y: 130 }, title: "none" },
  ];
}
