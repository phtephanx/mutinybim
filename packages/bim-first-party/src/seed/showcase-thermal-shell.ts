// SPDX-License-Identifier: Apache-2.0
import {
  ANALYTICAL_STAND_IN_KEY,
  OPENING_SILL_KEY,
  SHELL_DROP_WORDS,
  analyticalSourceValues,
  asElementId,
  detectRoomsFromWalls,
  isAnalyticalStandIn,
  matchShellSpaces,
  planAnalyticalShell,
  type AnalyticalShellPlan,
  type Command,
  type ModelState,
  type PartTypeDefinition,
  type ShellOpeningSource,
  type ShellSpaceSource,
  type ShellWallSource,
} from "@permitzip/bim-kernel";

/**
 * M-307: a thermal shell from a linked model.
 *
 * A model whose architecture is only a linked IFC has no rooms for loads or
 * an energy model to read: a linked model is read-only. Here the rows of a
 * synthetic linked school wing (12 m by 8 m: outside walls that stop at each
 * other's faces, a south wall drawn as block and facing, a wall along the commons, a
 * partition, furring and a parapet) are drawn on Level 1 as native analytical
 * stand-ins, the way `building.thermalShellFromLink` draws them: the kernel
 * plans the wall lines (`planAnalyticalShell`) and pairs the rooms
 * (`matchShellSpaces`). Every stand-in carries `analytical.stand_in` and the
 * linked GlobalIds it came from.
 *
 * A steel post stands inside the commons stand-in wall. It is no clash:
 * the linked wall is the one that is built. Synthetic, in its own group,
 * shown only on M-307. The rooms the walls close are labelled, not placed:
 * a space in each would join the Showcase building's own loads and checks.
 */

// East of the footings of S-505 and the parts of G-909, clear of every other demonstration.
export const THERMAL_SHELL_X0 = 600_000;
export const THERMAL_SHELL_Y0 = 300_000;
const X0 = THERMAL_SHELL_X0;
const Y0 = THERMAL_SHELL_Y0;
const at = (x: number, y: number) => ({ x: X0 + x, y: Y0 + y });

export const THERMAL_SHELL_GROUP = "group-m307-thermal-shell";
export const THERMAL_SHELL_SHEET = "sheet-m307";
export const THERMAL_SHELL_PLAN_VIEW = "view-m307-plan";
export const THERMAL_SHELL_SECTION_VIEW = "view-m307-section";
export const THERMAL_SHELL_NOTE = "note-m307-basis";
export const THERMAL_SHELL_POST = "m307-post";
/** The linked model the rows stand for. */
export const THERMAL_SHELL_LINK = "showcase-linked-school-wing";
const PREFIX = "m307-shell";
const HEIGHT_MM = 3300;

const wall = (globalId: string, x0: number, y0: number, x1: number, y1: number, thicknessMm: number, baseMm = 0, topMm = HEIGHT_MM): ShellWallSource => ({ globalId, start: at(x0, y0), end: at(x1, y1), thicknessMm, baseMm, topMm });
const opening = (globalId: string, openingKind: "door" | "window", x: number, y: number, widthMm: number, baseMm: number, topMm: number): ShellOpeningSource => ({ globalId, openingKind, center: at(x, y), widthMm, baseMm, topMm });
const room = (globalId: string, number: string, name: string, x0: number, y0: number, x1: number, y1: number) => ({ globalId, number, name, box: [X0 + x0, Y0 + y0, 0, X0 + x1, Y0 + y1, 3000] });

/**
 * The linked walls, as the linked reads give them (synthetic). Outside walls are 254 mm and partitions 150 and
 * 127 mm, the Showcase's own wall types, so the stand-ins add no row to the wall type schedule on A-103.
 */
export const THERMAL_SHELL_LINKED_WALLS: readonly ShellWallSource[] = [
  // The south wall is drawn as two layers: 140 mm block and a 90 mm facing, 24 mm clear of it. 254 mm in all.
  wall("m307-w-south", 0, 57, 12000, 57, 140),
  wall("m307-w-south-facing", 0, -82, 12000, -82, 90),
  wall("m307-w-north", 0, 8000, 12000, 8000, 254),
  wall("m307-w-west", 0, 127, 0, 7873, 254),
  wall("m307-w-east", 12000, 127, 12000, 7873, 254),
  wall("m307-w-commons", 127, 5000, 11873, 5000, 150),
  wall("m307-w-partition", 6000, 127, 6000, 4925, 127),
  wall("m307-w-furring", 142, 127, 142, 4925, 30),
  wall("m307-w-parapet", 0, 0, 12000, 0, 254, HEIGHT_MM, 4000),
];

export const THERMAL_SHELL_LINKED_OPENINGS: readonly ShellOpeningSource[] = [
  // One 2.4 m window to each room.
  opening("m307-win-101", "window", 3000, 0, 2400, 900, 2700),
  opening("m307-win-102", "window", 9000, 0, 2400, 900, 2700),
  opening("m307-win-100", "window", 9000, 8000, 2400, 900, 2700),
  // The classroom door is in a wall between two rooms, so it is left out. The wing has no outside door here:
  // one would be an exit discharge for the Showcase's emergency lighting check to light.
  opening("m307-door-101", "door", 2950, 5000, 900, 0, 2100),
];

export const THERMAL_SHELL_LINKED_ROOMS: ReadonlyArray<ShellSpaceSource & { readonly number: string; readonly name: string }> = [
  room("m307-sp-101", "TS-101", "Classroom", 127, 127, 5936, 4925),
  room("m307-sp-102", "TS-102", "Classroom", 6064, 127, 11873, 4925),
  room("m307-sp-100", "TS-100", "Commons", 127, 5075, 11873, 7873),
];

/** The stand-in walls and openings the kernel plans from the linked rows. */
export function showcaseThermalShellPlan(): AnalyticalShellPlan {
  return planAnalyticalShell(THERMAL_SHELL_LINKED_WALLS, THERMAL_SHELL_LINKED_OPENINGS, { floorMm: 0, heightMm: HEIGHT_MM });
}

// Thermal values for the stand-in glazing, as the Showcase's own: the linked rows carry none.
const GLAZING = { u_value: 1.98, shgc: 0.34, "architecture.thermal_transmittance": 1.98, "architecture.shgc": 0.34 };

const standIn = (sources: readonly string[]) => ({ [ANALYTICAL_STAND_IN_KEY]: true, ...analyticalSourceValues(THERMAL_SHELL_LINK, sources) });

/** A 100 mm square steel post, 3 m tall: the kind of part that stands in a wall another model draws. */
const POST_TYPE: PartTypeDefinition = {
  familyName: "Steel post", typeName: "100 x 100, 3 m", category: "generic",
  typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
  geometry: [{ kind: "extrusion", profile: [[-50, -50], [50, -50], [50, 50], [-50, 50]], z: 0, height: 3000 }],
  symbol: [{ kind: "polyline", points: [[-50, -50], [50, -50], [50, 50], [-50, 50]], closed: true }],
  tagFields: ["mark"],
  source: { kind: "script", key: "showcase-m307" },
};

/** The stand-in walls, outside windows, floor and roof, and the post in the commons wall. */
export function showcaseThermalShell(): readonly Command[] {
  const plan = showcaseThermalShellPlan();
  const idOf = (key: string): string => `${PREFIX}-${key}`;
  const [first] = plan.footprints;
  if (!first || plan.openEnds.length > 0) throw new Error("showcase: the M-307 thermal shell does not close");
  const footprint = first.map((p) => ({ x: p.x, y: p.y }));
  return [
    ...plan.walls.map((w): Command => ({
      type: "create_element",
      elementId: idOf(w.key),
      levelId: "L1",
      kind: "wall",
      placement: { kind: "line", start: w.start, end: w.end },
      typeId: w.exposure === "interior" ? "type-wall-interior" : "type-wall-stucco",
      size: { thicknessMm: w.thicknessMm, heightMm: HEIGHT_MM },
      values: standIn(w.sources),
    })),
    ...plan.openings.map((o, i): Command => ({
      type: "create_hosted",
      elementId: idOf(o.key),
      // A mark, so the Showcase's window schedule names the row.
      mark: `TS-W${i + 1}`,
      kind: "opening",
      openingType: o.openingKind,
      hostId: idOf(o.wall),
      s: o.alongMm,
      side: o.side,
      size: { widthMm: o.widthMm, heightMm: o.heightMm },
      values: { ...standIn([o.source]), "architecture.is_external": o.exterior, ...(o.sillMm > 0 ? { [OPENING_SILL_KEY]: o.sillMm } : {}), ...(o.openingKind === "window" ? GLAZING : {}) },
    })),
    { type: "create_element", elementId: `${PREFIX}-floor-1`, levelId: "L1", kind: "slab", typeId: "type-slab-terrazzo", placement: { kind: "area", outline: footprint }, size: { thicknessMm: 150 }, values: standIn([]) },
    { type: "create_element", elementId: `${PREFIX}-roof-1`, levelId: "L1", kind: "architecture.roof", typeId: "type-roof-standing-seam", placement: { kind: "area", outline: footprint }, size: { thicknessMm: 200 }, values: { ...standIn([]), "architecture.base_offset_mm": HEIGHT_MM } },
    // In the body of the commons stand-in wall, 9 m along it.
    { type: "place_part", partId: THERMAL_SHELL_POST, typeId: "m307-post-type", partType: POST_TYPE, levelId: "L1", position: at(9000, 5000), mark: "SP-1" },
  ];
}

/** A room the stand-in walls close, paired with the linked room it stands for. */
export interface ThermalShellRoom {
  readonly number: string;
  readonly name: string;
  /** The linked room's GlobalId. */
  readonly globalId: string;
  readonly areaM2: number;
  /** A point inside the room (model mm): where the script places its space. */
  readonly seed: { readonly x: number; readonly y: number };
}

/**
 * The rooms the stand-in walls close, each paired with its linked room: what `building.thermalShellFromLink`
 * places a space in. Read here, not placed: a space in each would join the Showcase building's own loads,
 * energy model, lighting checks and room schedules. Run after `showcaseThermalShell`.
 */
export function showcaseThermalShellRooms(model: ModelState): readonly ThermalShellRoom[] {
  const rooms = detectRoomsFromWalls(model.elements, asElementId("L1")).filter((r) => r.boundary.some((b) => b.elementId.startsWith(`${PREFIX}-`)));
  const match = matchShellSpaces(rooms.map((r) => ({ key: r.key, outline: r.outline })), THERMAL_SHELL_LINKED_ROOMS);
  if (match.matched.length !== THERMAL_SHELL_LINKED_ROOMS.length) throw new Error("showcase: an M-307 linked room has no closed room");
  return match.matched
    .flatMap((m): ThermalShellRoom[] => {
      const room = rooms.find((r) => r.key === m.room);
      const linked = THERMAL_SHELL_LINKED_ROOMS.find((s) => s.globalId === m.space);
      return room && linked ? [{ number: linked.number, name: linked.name, globalId: linked.globalId, areaM2: Math.round(room.areaM2 * 10) / 10, seed: { x: room.seed.x, y: room.seed.y } }] : [];
    })
    .sort((a, b) => a.number.localeCompare(b.number));
}

/** The plan with a label in each room the walls close, the note and sheet M-307. Run after `showcaseThermalShell`. */
export function showcaseThermalShellSheet(model: ModelState): readonly Command[] {
  const plan = showcaseThermalShellPlan();
  const ids = Object.keys(model.elements).filter((id) => id.startsWith("m307-") && model.elements[id]?.kind !== "part_type");
  const standIns = ids.filter((id) => isAnalyticalStandIn(model.elements[id]));
  const rooms = showcaseThermalShellRooms(model);
  const outside = plan.walls.filter((w) => w.exposure === "exterior" || w.exposure === "mixed").length;
  const longest = plan.snapped.reduce((most, s) => Math.max(most, Math.abs(s.moveMm)), 0);
  const short = (globalId: string): string => globalId.replace(/^m307-/, "").toUpperCase();
  const leftOut = [...plan.droppedWalls, ...plan.droppedOpenings].map((d) => `${short(d.globalId)} (${SHELL_DROP_WORDS[d.reason].toUpperCase()})`);
  const merged = plan.merged.map((m) => `${m.sources.map(short).join(" + ")} AS ${m.how.toUpperCase()} OF ONE WALL`);
  const show = { [THERMAL_SHELL_GROUP]: "show" as const };
  // The linked rows as the link draws them, dashed over the stand-ins: where a wall stops short, sits beside another or is left out.
  const linkedOutline = (id: string, a: { x: number; y: number }, b: { x: number; y: number }, halfMm: number): Command => {
    const along = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    const min = { x: Math.min(a.x, b.x) - (along ? 0 : halfMm), y: Math.min(a.y, b.y) - (along ? halfMm : 0) };
    const max = { x: Math.max(a.x, b.x) + (along ? 0 : halfMm), y: Math.max(a.y, b.y) + (along ? halfMm : 0) };
    return { type: "add_drawing_item", itemId: `link-${id}`, ownerId: THERMAL_SHELL_PLAN_VIEW, shape: "rect", points: [min, max], lineStyle: { weight: "thin", pattern: "dashed" } };
  };
  const onFloor = THERMAL_SHELL_LINKED_WALLS.filter((w) => w.baseMm < HEIGHT_MM);
  return [
    { type: "create_group", groupId: THERMAL_SHELL_GROUP, name: "M-307 Thermal shell from a linked model", description: "Analytical stand-ins drawn from a linked model's walls, windows and rooms; shown only on M-307.", defaultVisibility: "hide" },
    { type: "assign_elements_to_group", ids, groupId: THERMAL_SHELL_GROUP },
    {
      type: "create_view",
      viewId: THERMAL_SHELL_PLAN_VIEW,
      name: "Thermal shell from a linked model",
      viewType: "floor_plan",
      crop: { min: at(-1500, -1500), max: at(13500, 9500) },
      props: { level: "Level 1", scale: 48, discipline: "mechanical", groupDisplay: show },
    },
    { type: "create_sheet", sheetId: THERMAL_SHELL_SHEET, number: "M-307", name: "THERMAL SHELL FROM A LINKED MODEL", discipline: "mechanical", group: "Mechanical", sortOrder: 407 },
    { type: "place_viewport", viewportId: "vp-m307-plan", sheetId: THERMAL_SHELL_SHEET, viewId: THERMAL_SHELL_PLAN_VIEW, center: { x: 220, y: 290 } },
    // A section through a classroom window, the commons wall beside the post and the commons window: the stand-in floor and roof.
    {
      type: "create_view",
      viewId: THERMAL_SHELL_SECTION_VIEW,
      name: "Section through the stand-in shell",
      viewType: "section",
      crop: { min: { x: 0, y: -600 }, max: { x: 11000, y: 4200 } },
      props: { scale: 48, discipline: "mechanical", groupDisplay: show, section: { start: at(9400, -1500), end: at(9400, 9500), depthMm: 600, direction: 1, referencingViewId: THERMAL_SHELL_PLAN_VIEW } },
    },
    { type: "place_viewport", viewportId: "vp-m307-section", sheetId: THERMAL_SHELL_SHEET, viewId: THERMAL_SHELL_SECTION_VIEW, center: { x: 220, y: 480 } },
    ...onFloor.map((w) => linkedOutline(w.globalId, w.start, w.end, w.thicknessMm / 2)),
    ...THERMAL_SHELL_LINKED_OPENINGS.map((o) => {
      const host = onFloor.find((w) => Math.abs(w.start.y - w.end.y) < 1 ? Math.abs(o.center.y - w.start.y) <= w.thicknessMm : Math.abs(o.center.x - w.start.x) <= w.thicknessMm);
      const half = (host?.thicknessMm ?? 200) / 2 + 60;
      return linkedOutline(o.globalId, { x: o.center.x - o.widthMm / 2, y: o.center.y }, { x: o.center.x + o.widthMm / 2, y: o.center.y }, half);
    }),
    // Each room the walls close, named for its linked room: where the script places a space.
    ...rooms.map((r): Command => ({
      type: "create_text_note",
      itemId: `note-m307-room-${r.number.toLowerCase()}`,
      ownerId: THERMAL_SHELL_PLAN_VIEW,
      // West of the section line, which runs 9.4 m along the wing.
      at: { x: r.seed.x - 2600, y: r.seed.y + 350 },
      width: 60,
      textSize: 2.2,
      paragraphs: [{ runs: [{ text: `${r.number} ${r.name.toUpperCase()}`, bold: true }] }, { runs: [{ text: `LINKED ROOM, ${r.areaM2} M2 CLOSED` }] }],
    })),
    {
      type: "create_text_note",
      itemId: THERMAL_SHELL_NOTE,
      ownerId: THERMAL_SHELL_SHEET,
      at: { x: 450, y: 60 },
      width: 300,
      textSize: 2.6,
      paragraphs: [
        { runs: [{ text: "THERMAL SHELL FROM A LINKED MODEL", bold: true }] },
        { runs: [{ text: `1. THE ARCHITECTURE HERE IS A LINKED IFC (SYNTHETIC ROWS): ${THERMAL_SHELL_LINKED_WALLS.length} WALLS, ${THERMAL_SHELL_LINKED_OPENINGS.length} DOORS AND WINDOWS, ${THERMAL_SHELL_LINKED_ROOMS.length} ROOMS. A LINKED MODEL IS READ-ONLY, SO LOADS AND THE ENERGY MODEL HAVE NO ROOMS TO READ.` }] },
        { runs: [{ text: `2. building.thermalShellFromLink DRAWS THEM AS NATIVE ANALYTICAL STAND-INS: ${plan.walls.length} WALLS (${outside} FACING OUTSIDE), ${plan.openings.length} OUTSIDE WINDOWS, A FLOOR AND A ROOF, AND A SPACE IN EACH ROOM THE WALLS CLOSE.` }] },
        { runs: [{ text: `3. LEFT OUT: ${leftOut.join("; ")}. MERGED: ${merged.join("; ")}. ${plan.snapped.length} WALL ENDS MOVED UP TO ${Math.round(longest)} MM TO MEET THE WALL THEY STOP AT. ${plan.openEnds.length} ENDS LEFT OPEN.` }] },
        { runs: [{ text: `4. THE STAND-IN WALLS CLOSE ${rooms.length} ROOMS, ONE FOR EACH LINKED ROOM: ${rooms.map((r) => `${r.number} ${r.name.toUpperCase()} (${r.areaM2} M2)`).join(", ")}. THE SCRIPT PLACES A SPACE IN EACH WITH THE LINKED ROOM'S NAME, NUMBER AND GLOBALID. THEY ARE LEFT UNPLACED HERE, SO THE SHOWCASE BUILDING'S OWN LOADS, ENERGY MODEL AND LIGHTING CHECKS ARE NOT CHANGED BY A DEMONSTRATION.` }] },
        { runs: [{ text: `5. ${standIns.length} STAND-INS CARRY analytical.stand_in AND THE LINKED GLOBALIDS THEY CAME FROM. CLASH CHECKS LEAVE A STAND-IN OUT: POST SP-1 STANDS IN THE COMMONS STAND-IN WALL WITH NO HARD CLASH, BECAUSE THE LINKED WALL IS THE ONE THAT IS BUILT. A REAL WALL THERE WOULD CLASH.` }] },
        { runs: [{ text: "6. ON THE PLAN, DASHED OUTLINES ARE THE LINKED WALLS, DOORS AND WINDOWS AS THE LINK DRAWS THEM; THE WALLS DRAWN SOLID ARE THE STAND-INS. THE SECTION CUTS THE STAND-IN FLOOR AND ROOF." }] },
        { runs: [{ text: "7. SYNTHETIC DEMONSTRATION. STAND-IN GEOMETRY FOR LOADS: CHECK BUILD-UPS, GLAZING AND ROOM USES BEFORE RELYING ON RESULTS." }] },
      ],
    },
  ];
}
