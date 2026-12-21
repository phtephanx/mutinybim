/** @jest-environment node */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import {
  DEFAULT_SETTINGS,
  doorwayObstructions,
  executeCommand,
  findPathsOfTravel,
  lengthText,
  openingThroat,
  planObstaclesInBand,
  pointOutlineDistance,
  segmentOutlineDistance,
  standingPoint,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type PathOfTravelInput,
  type PlanObstacle,
  type Revision,
} from "../src/index";

/**
 * A 6 m by 4 m room (wall centre lines), walls 200 mm thick and 3 m tall. A 100 mm
 * partition runs north from the south wall at x = 2000 to y = 2800, so from the
 * west half to the east half a body goes round its end: the gap between the
 * partition's end and the north wall's inner face (y 3900) is 1100 mm. One
 * 914 mm door, 2134 mm tall, in the south wall at x = 4000.
 */
const ORIGIN = { id: "west", at: { x: 1000, y: 1000 } };
const DOOR_AT = { x: 4000, y: 0 };

function run(initial: ModelState, commands: readonly Command[]): ModelState {
  return withUpgradePolicy(() => true, () => {
    let m = initial;
    for (const cmd of commands) {
      const res = executeCommand(m, cmd);
      if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.code} — ${res.error.message}`);
      m = res.model;
    }
    return m;
  });
}

function room(extra: readonly Command[] = []): ModelState {
  return run(
    { modelId: "path-of-travel-test", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS },
    [
      { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
      {
        type: "add_architecture", levelId: "L1", rooms: [], casework: [],
        walls: [
          { wallId: "w-s", start: { x: 0, y: 0 }, end: { x: 6000, y: 0 }, thicknessMm: 200, heightMm: 3000 },
          { wallId: "w-e", start: { x: 6000, y: 0 }, end: { x: 6000, y: 4000 }, thicknessMm: 200, heightMm: 3000 },
          { wallId: "w-n", start: { x: 6000, y: 4000 }, end: { x: 0, y: 4000 }, thicknessMm: 200, heightMm: 3000 },
          { wallId: "w-w", start: { x: 0, y: 4000 }, end: { x: 0, y: 0 }, thicknessMm: 200, heightMm: 3000 },
          { wallId: "w-part", start: { x: 2000, y: 100 }, end: { x: 2000, y: 2800 }, thicknessMm: 100, heightMm: 3000 },
        ],
        openings: [{ openingId: "door-1", wallId: "w-s", kind: "door", offsetMm: 4000, widthMm: 914, heightMm: 2134, mark: "D1" }],
      },
      ...extra,
    ],
  );
}

const chair = (id: string, x: number, y: number, extra: Record<string, unknown> = {}): Command => ({
  type: "create_element", elementId: id, levelId: "L1", kind: "component", category: "furniture",
  placement: { kind: "point", position: { x, y } }, size: { widthMm: 500, depthMm: 500 }, ...extra,
} as Command);

const BAND = { bottomMm: 50, topMm: 2000 };

function routeFrom(m: ModelState, widthMm: number, extra: Partial<PathOfTravelInput> = {}, band = BAND) {
  const read = planObstaclesInBand(m, "L1", band);
  const res = findPathsOfTravel({ obstacles: read.obstacles, origins: [ORIGIN], targets: [{ id: "D1", at: DOOR_AT }], widthMm, ...extra });
  return { read, res, route: res.routes[0]! };
}

/** Every reported piece, measured again here against every outline: none closer than `need`. */
function expectClear(route: readonly { x: number; y: number }[], obstacles: readonly PlanObstacle[], need: number) {
  for (let k = 0; k + 1 < route.length; k++) {
    for (const o of obstacles) expect(segmentOutlineDistance(route[k]!, route[k + 1]!, o.outline)).toBeGreaterThanOrEqual(need - 1e-6);
  }
}

describe("planObstaclesInBand", () => {
  it("reads the walls cut at the door, a chair in the band, and leaves the door's head out below it", () => {
    const read = planObstaclesInBand(room([chair("chair-1", 4000, 2000)]), "L1", BAND);
    const ids = new Set(read.obstacles.map((o) => o.id));
    expect([...ids].sort()).toEqual(["chair-1", "w-e", "w-n", "w-part", "w-s", "w-w"]);
    expect(read.obstacles.every((o) => o.grade === "exact")).toBe(true);
    expect(read.unread).toEqual([]);
    expect(read.openings).toEqual([expect.objectContaining({ id: "door-1", mark: "D1", widthMm: 914, depthMm: 200 })]);
    expect(read.openings[0]!.center.x).toBeCloseTo(4000, 6);
    // Nothing of the south wall stands in the doorway below the head.
    for (const o of read.obstacles.filter((x) => x.id === "w-s")) {
      const xs = o.outline.map((p) => p.x);
      expect(Math.max(...xs) <= 4000 - 457 + 1e-6 || Math.min(...xs) >= 4000 + 457 - 1e-6).toBe(true);
    }
  });

  it("takes the door's head once the band reaches above it", () => {
    const low = planObstaclesInBand(room(), "L1", BAND).obstacles.filter((o) => o.id === "w-s").length;
    const high = planObstaclesInBand(room(), "L1", { bottomMm: 50, topMm: 2500 }).obstacles.filter((o) => o.id === "w-s").length;
    expect(high).toBe(low + 1);
  });

  it("leaves out a piece that stands wholly above the band", () => {
    const m = room([chair("shelf", 4000, 2000, { category: "casework", size: { widthMm: 500, depthMm: 300, heightMm: 400 }, baseOffsetMm: 1500 })]);
    expect(planObstaclesInBand(m, "L1", { bottomMm: 50, topMm: 1400 }).obstacles.some((o) => o.id === "shelf")).toBe(false);
    expect(planObstaclesInBand(m, "L1", BAND).obstacles.some((o) => o.id === "shelf")).toBe(true);
  });

  it("names what stands in a doorway, and not the wall beside it", () => {
    expect(doorwayObstructions(planObstaclesInBand(room(), "L1", BAND))).toEqual([]);
    const blocked = planObstaclesInBand(room([chair("in-door", 4000, 0)]), "L1", BAND);
    expect(doorwayObstructions(blocked)).toEqual([{ opening: "door-1", by: ["in-door"] }]);
    // In front of the door, past the wall's face: only within the approach asked for.
    const front = planObstaclesInBand(room([chair("in-front", 4000, 500)]), "L1", BAND);
    expect(doorwayObstructions(front)).toEqual([]);
    expect(doorwayObstructions(front, 457.5)).toEqual([{ opening: "door-1", by: ["in-front"] }]);
    // Above the head the band takes the wall over the door.
    expect(doorwayObstructions(planObstaclesInBand(room(), "L1", { bottomMm: 50, topMm: 2500 }))).toEqual([{ opening: "door-1", by: ["w-s"] }]);
  });

  it("refuses a missing level and an empty band", () => {
    expect(() => planObstaclesInBand(room(), "nope", BAND)).toThrow();
    expect(() => planObstaclesInBand(room(), "L1", { bottomMm: 900, topMm: 900 })).toThrow();
  });
});

describe("findPathsOfTravel", () => {
  it("goes round the partition's end, and every piece keeps half the width clear, measured exactly", () => {
    const { read, route } = routeFrom(room(), 600);
    expect(route.status).toBe("reached");
    if (route.status !== "reached") return;
    expect(route.target).toBe("D1");
    expect(route.startMovedMm).toBe(0);
    expectClear(route.route, read.obstacles, 300);
    expect(route.minClearanceMm).toBeGreaterThanOrEqual(300);
    // Any route crosses x = 2000 north of the partition's end by at least half the width.
    const corner = { x: 2000, y: 2800 + 300 };
    const bound = Math.hypot(corner.x - ORIGIN.at.x, corner.y - ORIGIN.at.y) + Math.hypot(DOOR_AT.x - corner.x, DOOR_AT.y - corner.y);
    expect(route.lengthMm).toBeGreaterThanOrEqual(bound - 1);
    expect(route.lengthMm).toBeLessThanOrEqual(bound * 1.1);
    // The gap round the partition's end is its narrowest, bounded by the partition and the north wall.
    expect(route.narrowest?.widthMm).toBeGreaterThan(1000);
    expect(route.narrowest?.widthMm).toBeLessThan(1200);
  });

  it("refuses a body wider than the door, and lets it through the door's throat at the door's clear width", () => {
    const m = room();
    // Past the door, outside: a 914 mm door does not let a 915 mm body by.
    const outside = { id: "out", at: { x: 4000, y: -1000 } };
    const read0 = planObstaclesInBand(m, "L1", BAND);
    expect(findPathsOfTravel({ obstacles: read0.obstacles, origins: [ORIGIN], targets: [outside], widthMm: 915 }).routes[0]).toMatchObject({ status: "not_found" });
    // At the door itself, held there: the body cannot stand in the doorway.
    const wide = routeFrom(m, 915, { targets: [{ id: "D1", at: DOOR_AT, snapMm: 0 }] });
    expect(wide.res.targetsBlocked).toEqual(["D1"]);
    expect(wide.route).toMatchObject({ status: "not_found" });
    const read = planObstaclesInBand(m, "L1", BAND);
    const throats = read.openings.map((o) => openingThroat(o, 457.5, 815));
    const { route } = routeFrom(m, 915, { throats, targets: [{ id: "D1", at: DOOR_AT, snapMm: 0 }] });
    expect(route.status).toBe("reached");
    if (route.status !== "reached") return;
    expect(route.through).toEqual(["door-1"]);
    expect(route.route[route.route.length - 1]).toEqual(DOOR_AT);
    expect(findPathsOfTravel({ obstacles: read.obstacles, throats, origins: [ORIGIN], targets: [outside], widthMm: 915 }).routes[0]).toMatchObject({ status: "reached", through: ["door-1"] });
    expect(route.minClearanceMm).toBeGreaterThanOrEqual(407.5);
  });

  it("requires a clear connector when a coarse cell would move an endpoint past its snap radius", () => {
    // A 790 mm door in a 100 mm wall. Its grid centre (0, -150) has
    // hypot(395, 100) > 400 mm clearance, but the doorway has just 395 mm.
    const jamb = (x0: number, x1: number): PlanObstacle => ({
      id: "wall", grade: "exact",
      outline: [{ x: x0, y: -50 }, { x: x1, y: -50 }, { x: x1, y: 50 }, { x: x0, y: 50 }],
    });
    const door = { id: "D1", at: { x: 0, y: 0 }, snapMm: 0 };
    const roomPoint = { id: "room", at: { x: 0, y: -1750 } };
    const spec: PathOfTravelInput = {
      obstacles: [jamb(-1800, -395), jamb(395, 1800)],
      area: { min: { x: -1800, y: -1950 }, max: { x: 1800, y: 450 } },
      cellMm: 400, widthMm: 800, origins: [roomPoint], targets: [door],
    };
    const blocked = findPathsOfTravel(spec);
    expect(blocked.targetsBlocked).toEqual(["D1"]);
    expect(blocked.routes[0]).toMatchObject({ status: "not_found" });
    expect(findPathsOfTravel({ ...spec, origins: [door], targets: [roomPoint] }).routes[0])
      .toMatchObject({ status: "not_found", reason: "no_room_at_origin" });
    expect(findPathsOfTravel({ ...spec, targets: [{ ...door, snapMm: 149 }] }).targetsBlocked).toEqual(["D1"]);
    expect(findPathsOfTravel({ ...spec, origins: [{ ...door, snapMm: 150 }], targets: [roomPoint] }).routes[0])
      .toMatchObject({ status: "reached", startMovedMm: 150 });

    const throat = openingThroat({ id: door.id, mark: "D1", center: door.at, along: { x: 1, y: 0 }, widthMm: 790, depthMm: 100 }, 400, 780);
    const allowed = findPathsOfTravel({ ...spec, throats: [throat] });
    expect(allowed.targetsBlocked).toEqual([]);
    expect(allowed.routes[0]).toMatchObject({ status: "reached", route: [roomPoint.at, door.at], lengthMm: 1750 });
  });

  it("stops at the door's head when the band reaches above it", () => {
    expect(routeFrom(room(), 600, {}, { bottomMm: 50, topMm: 2500 }).route.status).toBe("not_found");
  });

  it("is closed by a chair in the gap, and by a zone a caller keeps clear", () => {
    expect(routeFrom(room([chair("chair-gap", 2000, 3350)]), 600).route.status).toBe("not_found");
    const read = planObstaclesInBand(room(), "L1", BAND);
    const zone: PlanObstacle = { id: "seat-zone", grade: "exact", outline: [{ x: 1900, y: 2800 }, { x: 2100, y: 2800 }, { x: 2100, y: 3900 }, { x: 1900, y: 3900 }] };
    const res = findPathsOfTravel({ obstacles: [...read.obstacles, zone], origins: [ORIGIN], targets: [{ id: "D1", at: DOOR_AT }], widthMm: 600 });
    expect(res.routes[0]!.status).toBe("not_found");
  });

  it("names the body an origin stands in, and moves a start only to a place in sight of it", () => {
    const inWall = findPathsOfTravel({
      obstacles: planObstaclesInBand(room(), "L1", BAND).obstacles,
      origins: [{ id: "in-wall", at: { x: 2000, y: 1500 } }], targets: [{ id: "D1", at: DOOR_AT }], widthMm: 600,
    }).routes[0]!;
    expect(inWall).toMatchObject({ status: "no_route", reason: "origin_inside", inside: "w-part" });

    // Beside the partition there is no room for 600 mm; the start moves out into the room, never through the partition.
    const tight = findPathsOfTravel({
      obstacles: planObstaclesInBand(room(), "L1", BAND).obstacles,
      origins: [{ id: "tight", at: { x: 1900, y: 1500 } }], targets: [{ id: "D1", at: DOOR_AT }], widthMm: 600,
    }).routes[0]!;
    expect(tight.status).toBe("reached");
    if (tight.status !== "reached") return;
    expect(tight.startMovedMm).toBeGreaterThan(0);
    expect(tight.route[0]!.x).toBeLessThan(2000);
  });

  it("keeps both endpoints inside the exact search rectangle, including partial cells and its maximum edge", () => {
    const to = (x: number) => ({ id: String(x), at: { x, y: 500 } });
    const spec = {
      origins: [to(0), to(1051)], targets: [to(1051), to(1050)], widthMm: 200, obstacles: [],
      area: { min: { x: 0, y: 0 }, max: { x: 1050, y: 1000 } }, cellMm: 400,
    };
    const result = findPathsOfTravel(spec);
    expect(result.targetsBlocked).toEqual(["1051"]);
    expect(result.routes[0]).toMatchObject({ status: "reached", target: "1050" });
    expect(result.routes[1]).toMatchObject({ status: "not_checked", reason: "outside_search_area" });
    expect(findPathsOfTravel({ ...spec, cellMm: 50 }).routes[0]).toMatchObject({ status: "reached", target: "1050" });
  });

  it("bounds the cell count even for long thin areas and prints refusals in the requested units", () => {
    const spec = {
      origins: [{ id: "west", at: { x: 0, y: 0 } }], targets: [], widthMm: 200, obstacles: [],
      area: { min: { x: 0, y: 0 }, max: { x: 10000, y: 1 } }, cellMm: 1, maxCells: 10,
    };
    for (const unitSystem of ["imperial", "metric"] as const) {
      const result = findPathsOfTravel({ ...spec, unitSystem });
      expect(result.cells).toBeLessThanOrEqual(10);
      expect(result.routes[0]).toMatchObject({ status: "not_found", message: expect.stringContaining(lengthText(result.cellMm, unitSystem)) });
    }
    expect(() => findPathsOfTravel({ ...spec, sampleMm: 0 })).toThrow();
    expect(() => findPathsOfTravel({ ...spec, maxCells: 0 })).toThrow();
  });

  it("reports an origin outside an explicit search area, and refuses an empty area and a zero width", () => {
    const obstacles = planObstaclesInBand(room(), "L1", BAND).obstacles;
    const res = findPathsOfTravel({
      obstacles, origins: [ORIGIN, { id: "far", at: { x: 50_000, y: 0 } }], targets: [{ id: "D1", at: DOOR_AT }], widthMm: 600,
      area: { min: { x: -500, y: -500 }, max: { x: 6500, y: 4500 } },
    });
    expect(res.cellMm).toBe(50);
    expect(res.routes.map((r) => r.status)).toEqual(["reached", "not_checked"]);
    expect(() => findPathsOfTravel({ obstacles, origins: [ORIGIN], targets: [], widthMm: 600, area: { min: { x: 0, y: 0 }, max: { x: 0, y: 10 } } })).toThrow();
    expect(() => findPathsOfTravel({ obstacles, origins: [ORIGIN], targets: [], widthMm: 0 })).toThrow();
  });

  it("starts a room from its most open spot: never in a body, and as far from everything as the grid finds", () => {
    // The room's inner faces: 100 mm in from the wall centre lines. Its widest clear circle is in the east part, 3800 mm across.
    const inner = [{ x: 100, y: 100 }, { x: 5900, y: 100 }, { x: 5900, y: 3900 }, { x: 100, y: 3900 }];
    const open = standingPoint(inner, planObstaclesInBand(room(), "L1", BAND).obstacles)!;
    expect(open.clearanceMm).toBeGreaterThan(1800);
    expect(open.clearanceMm).toBeLessThanOrEqual(1900);
    expect(open.at.x).toBeGreaterThan(2050 + 1800);
    // A table there: the spot moves off it, and is no closer to anything than it says.
    const obstacles = planObstaclesInBand(room([chair("table", open.at.x, open.at.y, { size: { widthMm: 1200, depthMm: 1200 } })]), "L1", BAND).obstacles;
    const moved = standingPoint(inner, obstacles)!;
    for (const o of obstacles) expect(pointOutlineDistance(moved.at, o.outline)).toBeGreaterThanOrEqual(moved.clearanceMm - 1e-9);
    expect(moved.clearanceMm).toBeGreaterThan(600);
    expect(moved.clearanceMm).toBeLessThan(open.clearanceMm);
  });

  it("reports the nearest outline even when the tightest margin is outside the throat", () => {
    const box = (x: number, y: number) => [{ x, y }, { x: x + 200, y }, { x: x + 200, y: 600 }, { x, y: 600 }];
    const route = findPathsOfTravel({
      area: { min: { x: -525, y: -525 }, max: { x: 2525, y: 525 } },
      origins: [{ id: "start", at: { x: 0, y: 0 } }], targets: [{ id: "end", at: { x: 2000, y: 0 } }],
      widthMm: 800,
      obstacles: [
        { id: "outside", grade: "exact", outline: box(200, 420) },
        { id: "inside", grade: "exact", outline: box(1700, 350) },
      ],
      throats: [{ id: "passage", widthMm: 600, outline: [
        { x: 1300, y: -500 }, { x: 2300, y: -500 }, { x: 2300, y: 500 }, { x: 1300, y: 500 },
      ] }],
    }).routes[0];
    // 420 - 400 = 20 mm outside, 350 - 300 = 50 mm inside.
    expect(route).toMatchObject({ status: "reached", lengthMm: 2000, minClearanceMm: 350, minClearanceIsLowerBound: false });
  });

  it("is the same answer run twice", () => {
    expect(routeFrom(room(), 600).res).toEqual(routeFrom(room(), 600).res);
  });
});

describe("circulation files carry no trade word", () => {
  const TRADE = ["electrical", "plumbing", "mechanical", "sanitary", "grease", "vent", "sewer", "drainage", "breaker", "panel", "circuit", "feeder", "receptacle", "conductor", "conduit", "voltage", "hvac", "duct", "diffuser", "airflow", "ventilation", "fixture", "gas", "sprinkler", "footing", "steel"];
  const dir = path.resolve(__dirname, "../src/circulation");
  it.each(readdirSync(dir).filter((f) => f.endsWith(".ts")))("%s", (name) => {
    const words = readFileSync(path.join(dir, name), "utf8").replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[^A-Za-z]+/).map((w) => w.toLowerCase());
    expect(TRADE.filter((t) => words.some((w) => w === t || w === `${t}s`))).toEqual([]);
  });
});
