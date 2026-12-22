// SPDX-License-Identifier: Apache-2.0
import {
  doorwayObstructions,
  findPathsOfTravel,
  openingThroat,
  planObstaclesInBand,
  spaceOutlines,
  standingPoint,
  unitSystemOf,
  type UnitSystem,
  type Command,
  type ModelState,
  type PathOfTravel,
  type Vec2,
} from "@permitzip/bim-kernel";

/**
 * A-1099: path of travel on the main building's Level 1. From the most open spot
 * in each room (never in a column or under a table) to the nearest of its three
 * exterior doors, D101, D105 and the front door D107, for a 36 in. body that narrows to 32 in. in a
 * doorway: round the walls, columns, desks, tables, casework and equipment that
 * stand between 50 mm and 2 m above the floor. Each route is checked exactly, and
 * the plan draws it; the note gives its length, the doors it goes through and the
 * narrowest place outside a doorway with what bounds it. The same kernel check
 * runs from a script as `building.pathOfTravel`. A layout check, not a code
 * determination: needs licensed review.
 */
export const PATH_OF_TRAVEL_SHEET = "sheet-a1099-path-of-travel";
export const PATH_OF_TRAVEL_PLAN = "view-a1099-path-of-travel";
const EXITS = ["d-101", "d-105", "d-107"] as const;
const WIDTH = 915;
const DOOR_WIDTH = 813;

/** The routes, or null when the main building isn't in the model. */
export function showcasePathsOfTravel(model: ModelState, unitSystem: UnitSystem = unitSystemOf(model)): {
  readonly unread: readonly string[];
  readonly routes: readonly PathOfTravel[]; readonly area: { min: Vec2; max: Vec2 }; readonly exits: Record<string, string>;
  readonly obstructed: readonly { readonly opening: string; readonly by: readonly string[] }[];
} | null {
  if (!EXITS.every((id) => model.elements[id]) || model.elements["L1"]?.kind !== "level") return null;
  const read = planObstaclesInBand(model, "L1", { bottomMm: 50, topMm: 2000 });
  const rooms = Object.values(model.elements)
    .filter((e) => e.kind === "space" && e.levelId === "L1" && /^10\d$/.test(e.number ?? ""))
    .sort((a, b) => ((a as { number: string }).number < (b as { number: string }).number ? -1 : 1));
  const origins = rooms.flatMap((s) => {
    if (s.kind !== "space") return [];
    const spot = spaceOutlines(model.elements, s).map((o) => standingPoint(o, read.obstacles)).filter((p) => p !== null).sort((a, b) => b.clearanceMm - a.clearanceMm)[0];
    return spot ? [{ id: `${s.number} ${s.name}`, at: spot.at }] : [];
  });
  const outlines = rooms.flatMap((s) => (s.kind === "space" ? spaceOutlines(model.elements, s) : [])).flat();
  if (!origins.length || !outlines.length) return null;
  const area = {
    min: { x: Math.min(...outlines.map((p) => p.x)) - 3000, y: Math.min(...outlines.map((p) => p.y)) - 3000 },
    max: { x: Math.max(...outlines.map((p) => p.x)) + 3000, y: Math.max(...outlines.map((p) => p.y)) + 3000 },
  };
  const doors = read.openings.filter((o) => (EXITS as readonly string[]).includes(o.id));
  const res = findPathsOfTravel({
    unitSystem,
    obstacles: read.obstacles,
    origins,
    targets: doors.map((o) => ({ id: o.mark || o.id, at: o.center, snapMm: 0 })),
    widthMm: WIDTH,
    throats: read.openings.map((o) => openingThroat(o, WIDTH / 2, DOOR_WIDTH)),
    area,
  });
  const inArea = (p: Vec2) => p.x >= area.min.x && p.x <= area.max.x && p.y >= area.min.y && p.y <= area.max.y;
  const obstructed = doorwayObstructions(read, WIDTH / 2).filter((d) => inArea(read.openings.find((o) => o.id === d.opening)!.center));
  return { unread: read.unread, routes: res.routes, area, exits: Object.fromEntries(read.openings.map((o) => [o.id, o.mark || o.id])), obstructed };
}

const metres = (mm: number) => `${(mm / 1000).toFixed(2)} m`;

function nameOf(model: ModelState, id: string | null): string {
  if (!id) return "nothing within 20 m";
  const el = model.elements[id] as { mark?: unknown; label?: unknown; name?: unknown; typeName?: unknown; kind?: string } | undefined;
  for (const v of [el?.mark, el?.label, el?.name, el?.typeName]) if (typeof v === "string" && v.trim()) return v;
  return el?.kind === "wall" ? `wall ${id}` : id;
}

export function showcasePathOfTravel(model: ModelState): Command[] {
  // The note is a fixed study snapshot. Label SI inputs and results together so it
  // stays accurate when the model is later switched to another display system.
  const study = showcasePathsOfTravel(model, "metric");
  if (!study) return [];
  const cmds: Command[] = [
    { type: "create_view", viewId: PATH_OF_TRAVEL_PLAN, name: "Level 1 path of travel", viewType: "floor_plan",
      crop: { min: { x: study.area.min.x + 1500, y: study.area.min.y + 1500 }, max: { x: study.area.max.x - 1500, y: study.area.max.y - 1500 } },
      props: {
        level: "Level 1", discipline: "architecture", scale: 96, showReferenceDisciplines: [],
        // Retain the actual obstacles, room labels and openings. Unrelated service
        // marks and section cuts compete with the route lines at this scale.
        hiddenCategories: ["grids", "run_labels", "part_marks"],
        showClearanceLabels: false,
      } },
  ];
  // Keep the door mark clear of the two disconnect symbols at this opening.
  const door = model.elements["d-102"];
  if (door?.kind === "opening") {
    cmds.push({
      type: "add_drawing_item", itemId: "tag-a1099-d102", ownerId: PATH_OF_TRAVEL_PLAN, shape: "tag",
      points: [{ x: door.position.x - 900, y: door.position.y }],
      tag: { elementId: door.id, template: "mark", textSizeMm: 2, leader: true },
    });
  }
  const lines: string[] = [];
  study.routes.forEach((r, i) => {
    if (r.status === "reached") {
      r.route.slice(1).forEach((b, k) => {
        cmds.push({ type: "add_drawing_item", itemId: `a1099-route-${i}-${k}`, ownerId: PATH_OF_TRAVEL_PLAN, shape: "line", points: [r.route[k]!, b], lineStyle: { weight: "wide" } });
      });
      const start = r.route[0]!;
      cmds.push({ type: "add_drawing_item", itemId: `a1099-start-${i}`, ownerId: PATH_OF_TRAVEL_PLAN, shape: "circle", points: [start, { x: start.x + 250, y: start.y }], lineStyle: { weight: "wide" } });
      const pinch = r.narrowest ? `narrowest ${metres(r.narrowest.widthMm)} between ${nameOf(model, r.narrowest.between[0])} and ${nameOf(model, r.narrowest.between[1])}` : "no width reading outside doorways";
      const via = r.through.map((t) => study.exits[t] ?? t).filter((door) => door !== r.target).join(", ");
      lines.push(`${r.origin}: ${metres(r.lengthMm)} to ${r.target}${via ? ` through ${via}` : ""}; ${pinch}.`);
    } else {
      lines.push(`${r.origin}: ${r.status.replace("_", " ").toUpperCase()}. ${r.message}`);
    }
  });
  cmds.push(
    { type: "create_sheet", sheetId: PATH_OF_TRAVEL_SHEET, number: "A-1099", name: "PATH OF TRAVEL", discipline: "architecture", group: "Architectural", sortOrder: 1099, titleBlock: "ansi_b_mutinybim" },
    { type: "place_viewport", viewportId: "vp-a1099-plan", sheetId: PATH_OF_TRAVEL_SHEET, viewId: PATH_OF_TRAVEL_PLAN, center: { x: 125, y: 150 } },
    {
      type: "create_text_note", itemId: "note-a1099-path-of-travel", ownerId: PATH_OF_TRAVEL_SHEET, at: { x: 240, y: 40 }, width: 108, textSize: 2.2,
      paragraphs: [
        { runs: [{ text: "PATH OF TRAVEL: LEVEL 1 ROOMS TO D101, D105 AND D107", bold: true }] },
        { runs: [{ text: `Study inputs: ${WIDTH} mm route, ${DOOR_WIDTH} mm in doorways. Obstacles checked from 50 mm to 2 m above the floor. Widths sampled outside doorways.` }] },
        ...(study.unread.length ? [{ runs: [{ text: `Incomplete check. Review ${study.unread.slice(0, 3).join(", ")}${study.unread.length > 3 ? " and " + (study.unread.length - 3) + " more" : ""} before relying on these routes.`, bold: true }] }] : []),
        ...lines.map((text) => ({ runs: [{ text }] })),
        ...study.obstructed.map((d) => ({ runs: [{ text: `In doorway ${study.exits[d.opening] ?? d.opening}: ${d.by.map((id) => nameOf(model, id)).join(", ")}.`, bold: true }] })),
        { runs: [{ text: "Layout check only, not a code determination: needs licensed review. Recheck after the layout changes.", italic: true }] },
      ],
    },
  );
  return cmds;
}
