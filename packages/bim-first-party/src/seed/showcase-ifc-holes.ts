// SPDX-License-Identifier: Apache-2.0
import { landImport, planIfcImport, polygonAreaAndCentroid, type Command, type ImportFeature, type ImportPoint, type ImportProduct, type ModelState } from "@permitzip/bim-kernel";

/**
 * G-914: openings with nothing in them, brought in from an IFC file. A wall and a floor slab come in through the
 * importer as they would from another tool's file, each with the openings the file cuts through it as opening elements
 * no door or window fills. The wall's pass-through, services hole and end doorway come in as the wall's own openings,
 * each with its GlobalId; the slab's shaft and L-shaped stair hole come in as holes in the slab.
 *
 * South of them, a wall of two leaves with a window standing in the cavity between them, linked to neither. Both leaves
 * come in, with no hole the file doesn't have, and the window stays on the linked model: a window here is drawn in the
 * middle of its wall, which would be 220 mm off. West of the campus, beside G-912, and shown only on this sheet.
 */
const SHEET = "sheet-g914-ifc-holes";
const PLAN = "view-g914-ifc-holes-plan";
const ELEVATION = "view-g914-ifc-holes-elev";
const CAVITY = "view-g914-ifc-cavity-plan";
const GROUP = "group-g914-ifc-holes";
export const IFC_HOLES_SHOWCASE_SHEET = SHEET;
export const IFC_HOLES_SHOWCASE_GROUP = GROUP;
/** The import's source key: each record lands as `imp.<key>.<GlobalId>`. */
const SOURCE_KEY = "showcase-ifc-holes";
const WALL_GLOBAL_ID = "3hOlEsWaLl0dQX3x8vUa1L";
const SLAB_GLOBAL_ID = "3hOlEsSlAb0dQX3x8vUa1L";
export const IFC_HOLES_WALL_ID = `imp.${SOURCE_KEY}.${WALL_GLOBAL_ID}`;
export const IFC_HOLES_SLAB_ID = `imp.${SOURCE_KEY}.${SLAB_GLOBAL_ID}`;
/** The three openings in the wall, by their GlobalIds in the file. */
const OPENING_GLOBAL_IDS = ["3hOlEsPaSs0dQX3x8vUa1L", "3hOlEsDuCt0dQX3x8vUa1L", "3hOlEsArCh0dQX3x8vUa1L"] as const;
export const IFC_HOLES_OPENING_IDS = OPENING_GLOBAL_IDS.map((g) => `imp.${SOURCE_KEY}.${g}`);
/** The two-leaf wall: its inner leaf, whole, and its outer leaf in two pieces, one each side of the window. */
const LEAF_GLOBAL_IDS = ["3hOlEsInNr0dQX3x8vUa1L", "3hOlEsOuTa0dQX3x8vUa1L", "3hOlEsOuTb0dQX3x8vUa1L"] as const;
export const IFC_CAVITY_LEAF_IDS = LEAF_GLOBAL_IDS.map((g) => `imp.${SOURCE_KEY}.${g}`);
/** The window in its cavity, by its GlobalId: it stays linked, so nothing lands for it. */
export const IFC_CAVITY_WINDOW_GLOBAL_ID = "3hOlEsWiNd0dQX3x8vUa1L";

/** Where it all is: 12 m north of G-912's partition, well west of the campus. */
export const IFC_HOLES_ORIGIN = { x: -200_000, y: 262_000 } as const;
const X0 = IFC_HOLES_ORIGIN.x;
const Y0 = IFC_HOLES_ORIGIN.y;
const LENGTH = 6000;
// 203 (8"), a thickness the Showcase's plain "Wall" rows already have, so A-103's wall type schedule gains no row.
const THICK = 203;
const HEIGHT = 2800;
/** The two-leaf wall's inner leaf is on this line, south of the wall with openings; its outer leaf's is 260 further south (a 57 mm cavity). */
const CAVITY_Y = -3000;
const OUTER_Y = CAVITY_Y - 260;

const pt = (x: number, y: number, z: number): ImportPoint => ({ x, y, z });

/** An upright prism over `ring` (plan corners) from `z0` to `z1`, as the reader hands one over. */
function prism(ring: readonly (readonly [number, number])[], z0: number, z1: number) {
  const base = ring.map(([x, y]) => pt(x, y, z0));
  const [origin] = base;
  if (!origin || base.length < 3) throw new Error("showcase: an IFC prism needs at least three base points");
  const points = [...base, ...ring.map(([x, y]) => pt(x, y, z1))];
  return { origin, extrusion: { base, along: pt(0, 0, z1 - z0) }, points, bounds: boundsOf(points) };
}

function boundsOf(points: readonly ImportPoint[]) {
  const min = pt(Math.min(...points.map((p) => p.x)), Math.min(...points.map((p) => p.y)), Math.min(...points.map((p) => p.z)));
  const max = pt(Math.max(...points.map((p) => p.x)), Math.max(...points.map((p) => p.y)), Math.max(...points.map((p) => p.z)));
  return { min, max };
}

/** An opening element with nothing in it, as the reader hands one over: its GlobalId, tag and body. */
function emptyOpening(sourceId: string, tag: string | undefined, ring: readonly (readonly [number, number])[], z0: number, z1: number): ImportFeature {
  const p = prism(ring, z0, z1);
  const { areaMm2 } = polygonAreaAndCentroid(p.extrusion.base);
  return { kind: "empty", points: p.points, volume: areaMm2 * (z1 - z0), sourceId, ...(tag ? { tag } : {}), extrusions: [p.extrusion] };
}

/** A box through the wall, `from`..`to` along it and `bottom`..`top` up it, 400 deep. */
const wallHole = (sourceId: string, tag: string | undefined, from: number, to: number, bottom: number, top: number) =>
  emptyOpening(sourceId, tag, [[X0 + from, Y0 - 200], [X0 + to, Y0 - 200], [X0 + to, Y0 + 200], [X0 + from, Y0 + 200]], bottom, top);

function product(sourceId: string, entity: string, name: string, tag: string, body: ReturnType<typeof prism>, features: readonly ImportFeature[], predefinedType: string): ImportProduct {
  return {
    sourceId, entity, physical: true, predefinedType, objectType: null, name, longName: null, tag,
    storeyId: "showcase-ifc-holes-level-1", // The wall takes the Showcase's plain "Wall" type, so it adds no row to A-103's wall type schedule.
    typeId: null, typeName: entity === "IfcWall" ? "Wall" : null, hostId: null, groupIds: [],
    geometry: { extrusions: [body.extrusion], bounds: body.bounds, unread: null },
    placement: { origin: body.origin, xAxis: pt(1, 0, 0), zAxis: pt(0, 0, 1), bounds: body.bounds },
    openings: features.length, features,
    properties: {}, overall: { width: null, height: null }, material: null, ports: [],
  };
}

/** The wall and slab as the IFC reader hands them to the importer. */
function importedProducts(): ImportProduct[] {
  const [pass, duct, arch] = OPENING_GLOBAL_IDS;
  const wall = product(WALL_GLOBAL_ID, "IfcWall", "Imported wall with openings", "W-IFC-2",
    prism([[X0, Y0 - THICK / 2], [X0 + LENGTH, Y0 - THICK / 2], [X0 + LENGTH, Y0 + THICK / 2], [X0, Y0 + THICK / 2]], 0, HEIGHT),
    [
      // A 1200 x 2400 pass-through from the floor.
      wallHole(pass, "P-1", 900, 2100, 0, 2400),
      // A 400 x 300 services hole at 1800.
      wallHole(duct, "S-1", 3000, 3400, 1800, 2100),
      // A doorless doorway at the wall's end: the file's box runs 300 past it, and only what is in the wall is cut.
      wallHole(arch, "P-2", 4900, 6300, 0, 2100),
    ], "STANDARD");
  // A 6000 x 4000 slab 200 thick, its top on the level, north of the wall: a 1000 x 1500 shaft and an L-shaped stair hole.
  const sx = X0, sy = Y0 + 1000;
  const slab = product(SLAB_GLOBAL_ID, "IfcSlab", "Imported floor with openings", "F-IFC-1",
    prism([[sx, sy], [sx + 6000, sy], [sx + 6000, sy + 4000], [sx, sy + 4000]], -200, 0),
    [
      emptyOpening("3hOlEsShAf0dQX3x8vUa1L", "SH-1", [[sx + 4200, sy + 1200], [sx + 5200, sy + 1200], [sx + 5200, sy + 2700], [sx + 4200, sy + 2700]], -300, 100),
      emptyOpening("3hOlEsStAi0dQX3x8vUa1L", "ST-1", [[sx + 600, sy + 600], [sx + 2800, sy + 600], [sx + 2800, sy + 1500], [sx + 1500, sy + 1500], [sx + 1500, sy + 3400], [sx + 600, sy + 3400]], -300, 100),
    ], "FLOOR");
  const [inner, outerLeft, outerRight] = LEAF_GLOBAL_IDS;
  const box = (x0: number, x1: number, y: number, thick: number, z0: number, z1: number) =>
    prism([[X0 + x0, Y0 + y - thick / 2], [X0 + x1, Y0 + y - thick / 2], [X0 + x1, Y0 + y + thick / 2], [X0 + x0, Y0 + y + thick / 2]], z0, z1);
  const leaf = (id: string, name: string, tag: string, from: number, to: number, y: number) => product(id, "IfcWall", name, tag, box(from, to, y, THICK, 0, HEIGHT), [], "STANDARD");
  // 1200 x 1200 at 900, 100 deep, between the outer leaf's two pieces: its middle is 220 from the inner leaf's.
  const window: ImportProduct = {
    ...product(IFC_CAVITY_WINDOW_GLOBAL_ID, "IfcWindow", "Window in the cavity", "WN-1", box(2400, 3600, CAVITY_Y - 220, 100, 900, 2100), [], "WINDOW"),
    overall: { width: 1200, height: 1200 },
  };
  return [
    wall, slab,
    leaf(inner, "Imported inner leaf", "W-IFC-3", 0, LENGTH, CAVITY_Y),
    leaf(outerLeft, "Imported outer leaf, west", "W-IFC-4", 0, 2400, OUTER_Y),
    leaf(outerRight, "Imported outer leaf, east", "W-IFC-5", 3600, LENGTH, OUTER_Y),
    window,
  ];
}

/** What the importer makes of them on `model`: the records to land, and its report. */
export function planShowcaseIfcHoles(model: ModelState) {
  const source = {
    id: "showcase-ifc-holes", label: "Wall and floor from another tool", disciplines: ["architecture"],
    storeys: [{ sourceId: "showcase-ifc-holes-level-1", name: "Level 1", elevationMm: 0 }], groups: [], products: importedProducts(), unreadable: [],
  };
  return planIfcImport(source, { model, referenceId: "showcase-ifc-holes", sourceKey: SOURCE_KEY });
}

/** The Showcase with the walls and slab landed as the importer lands them. */
export function showcaseIfcHoles(model: ModelState): ModelState {
  const plan = planShowcaseIfcHoles(model);
  if (plan.converted.has(IFC_CAVITY_WINDOW_GLOBAL_ID)) throw new Error("showcase: the window in the cavity converted; it would be drawn in the wrong place");
  for (const id of [IFC_HOLES_WALL_ID, IFC_HOLES_SLAB_ID, ...IFC_HOLES_OPENING_IDS, ...IFC_CAVITY_LEAF_IDS]) {
    if (!plan.records.some((r) => r.id === id)) throw new Error(`showcase: ${id} didn't convert (${JSON.stringify(plan.report.classes)})`);
  }
  const landed = landImport(model, plan.records);
  if (landed.dropped.length > 0) throw new Error(`showcase: the imported wall and slab didn't land (${JSON.stringify(landed.dropped)})`);
  return landed.model;
}

/** Sheet G-914: the wall in elevation, the wall and slab in plan and the two-leaf wall in plan, shown only here, and the note. */
export function showcaseIfcHolesSheet(): Command[] {
  const at = (x: number, y: number) => ({ x: X0 + x, y: Y0 + y });
  return [
    { type: "create_group", groupId: GROUP, name: "G-914 Imported Openings", description: "A wall and a slab from an IFC file whose openings nothing fills, and a two-leaf wall whose window stays linked; shown only on G-914.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", groupId: GROUP, ids: [IFC_HOLES_WALL_ID, IFC_HOLES_SLAB_ID, ...IFC_HOLES_OPENING_IDS, ...IFC_CAVITY_LEAF_IDS] },
    {
      type: "create_view", viewId: ELEVATION, name: "Imported wall with openings: elevation", viewType: "elevation",
      crop: { min: { x: 200, y: -300 }, max: { x: 6800, y: 3100 } },
      props: { scale: 50, discipline: "architecture", groupDisplay: { [GROUP]: "show" }, section: { start: at(-500, -1000), end: at(6500, -1000), depthMm: 2000, direction: 1 } },
    },
    {
      type: "create_view", viewId: PLAN, name: "Imported wall and floor with openings: plan", viewType: "floor_plan",
      crop: { min: at(-500, -800), max: at(6500, 5300) },
      props: { level: "Level 1", scale: 50, discipline: "architecture", groupDisplay: { [GROUP]: "show" } },
    },
    {
      type: "create_view", viewId: CAVITY, name: "Imported two-leaf wall: plan", viewType: "floor_plan",
      crop: { min: at(-300, OUTER_Y - 400), max: at(6300, CAVITY_Y + 400) },
      props: { level: "Level 1", scale: 50, discipline: "architecture", groupDisplay: { [GROUP]: "show" } },
    },
    { type: "create_sheet", sheetId: SHEET, number: "G-914", name: "IMPORTED OPENINGS", discipline: "general", group: "General", sortOrder: 914, titleBlock: "ansi_b_mutinybim" },
    {
      type: "create_text_note", itemId: "note-g914-ifc-holes", ownerId: SHEET, at: { x: 19, y: 21 }, width: 330, textSize: 2.6,
      paragraphs: [
        { runs: [{ text: "OPENINGS NOTHING FILLS, FROM AN IFC FILE (mm)", bold: true }] },
        { runs: [{ text: "Wall W-IFC-2: pass-through P-1 (1200 x 2400), services hole S-1 (400 x 300 at 1800) and doorway P-2, whose box runs 300 past the wall's end and is cut to it. Each is the wall's own opening, with its file GlobalId." }] },
        { runs: [{ text: "Floor F-IFC-1: shaft SH-1 and the L-shaped stair hole ST-1 are holes in the slab. A round, sloped or part-way opening, or one at the edge, keeps its host linked and says why." }] },
        { runs: [{ text: "Two-leaf wall W-IFC-3 to W-IFC-5 (plan at right): window WN-1 stands in the cavity, in front of the inner leaf. A window here is drawn in the middle of its wall, 220 off, so it stays linked, says why, and cuts no hole in the leaf." }] },
        { runs: [{ text: "Run ifc-holes to list them with ifc.holes(ctx, id)." }] },
      ],
    },
    { type: "place_viewport", viewportId: "vp-g914-ifc-holes-elev", sheetId: SHEET, viewId: ELEVATION, center: { x: 252, y: 110 }, scale: 50, title: "none" },
    { type: "place_viewport", viewportId: "vp-g914-ifc-holes-plan", sheetId: SHEET, viewId: PLAN, center: { x: 110, y: 160 }, scale: 50, title: "none" },
    { type: "place_viewport", viewportId: "vp-g914-ifc-cavity-plan", sheetId: SHEET, viewId: CAVITY, center: { x: 252, y: 180 }, scale: 50, title: "none" },
  ];
}
