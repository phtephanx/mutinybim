import {
  ANALYTICAL_SOURCE_IDS_KEY,
  ANALYTICAL_SOURCE_MODEL_KEY,
  ANALYTICAL_STAND_IN_KEY,
  analyticalSourceOf,
  analyticalSourceValues,
  isAnalyticalStandIn,
  matchShellSpaces,
  planAnalyticalShell,
  type ShellOpeningSource,
  type ShellWallSource,
} from "../src";

/**
 * A linked model's walls as built become wall lines that close rooms: the
 * worked example is a 10 m by 6 m block with one partition, drawn the way an
 * exported model draws it (walls stop at the face of the wall they meet).
 */

const wall = (globalId: string, x0: number, y0: number, x1: number, y1: number, thicknessMm = 200, baseMm = 0, topMm = 3000): ShellWallSource => ({ globalId, start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thicknessMm, baseMm, topMm });
const opening = (globalId: string, openingKind: ShellOpeningSource["openingKind"], x: number, y: number, widthMm: number, baseMm: number, topMm: number): ShellOpeningSource => ({ globalId, openingKind, center: { x, y }, widthMm, baseMm, topMm });

const BLOCK: readonly ShellWallSource[] = [
  wall("S", 0, 0, 10000, 0),
  wall("E", 10000, 100, 10000, 5900),
  wall("N", 10000, 6000, 0, 6000),
  wall("W", 0, 5900, 0, 100),
  wall("P", 5000, 100, 5000, 5900, 100),
];
const STOREY = { floorMm: 0, heightMm: 3000 };

const byKey = <T extends { readonly sources: readonly string[] }>(walls: readonly T[], id: string): T => {
  const found = walls.find((w) => w.sources.includes(id));
  if (!found) throw new Error(`no wall from ${id}`);
  return found;
};

describe("planAnalyticalShell", () => {
  it("moves ends that stop at a wall's face onto its centre line, so the rooms close", () => {
    const plan = planAnalyticalShell(BLOCK, [], STOREY);
    expect(plan.walls).toHaveLength(5);
    expect(plan.openEnds).toEqual([]);
    expect(plan.regions).toHaveLength(2);
    expect(plan.regions.map((r) => r.areaM2)).toEqual([30, 30]);
    // Six ends moved 100 mm each: both ends of the east wall, the west wall and the partition.
    expect(plan.snapped).toHaveLength(6);
    expect(plan.snapped.every((s) => s.moveMm === 100)).toBe(true);
    expect(byKey(plan.walls, "E")).toMatchObject({ start: { x: 10000, y: 0 }, end: { x: 10000, y: 6000 }, exposure: "exterior" });
    expect(plan.snapped.filter((s) => s.wall === byKey(plan.walls, "E").key).map((s) => s.join)).toEqual(["corner", "corner"]);
    expect(plan.snapped.filter((s) => s.wall === byKey(plan.walls, "P").key).map((s) => s.join)).toEqual(["tee", "tee"]);
  });

  it("says which walls face outside and traces the floor's outline", () => {
    const plan = planAnalyticalShell(BLOCK, [], STOREY);
    expect(byKey(plan.walls, "P").exposure).toBe("interior");
    expect(byKey(plan.walls, "P").exteriorSpans).toEqual([]);
    for (const id of ["S", "E", "N", "W"]) expect(byKey(plan.walls, id).exposure).toBe("exterior");
    // South wall runs west to east with the rooms on its left: outside is on its right.
    expect(byKey(plan.walls, "S").exteriorSpans).toEqual([{ fromMm: 0, toMm: 10000, outside: "right" }]);
    expect(plan.footprints).toHaveLength(1);
    expect(plan.footprints[0]).toHaveLength(4);
    expect(plan.footprints[0]).toEqual(expect.arrayContaining([{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 10000, y: 6000 }, { x: 0, y: 6000 }]));
    expect(plan.courts).toEqual([]);
  });

  it("merges side-by-side layers and end-to-end pieces, and names the sources of each wall", () => {
    const walls = [
      ...BLOCK.filter((w) => w.globalId !== "N"),
      // A 100 mm facing 40 mm clear of the south wall.
      wall("S-face", 0, -190, 10000, -190, 100),
      // The north wall in two pieces.
      wall("N1", 0, 6000, 4000, 6000),
      wall("N2", 4000, 6000, 10000, 6000),
    ];
    const plan = planAnalyticalShell(walls, [], STOREY);
    expect(plan.walls).toHaveLength(5);
    const south = byKey(plan.walls, "S");
    expect(south.sources).toEqual(["S", "S-face"]);
    expect(south.thicknessMm).toBe(340);
    expect(south.start.y).toBe(-70);
    const north = byKey(plan.walls, "N1");
    expect(north.sources).toEqual(["N1", "N2"]);
    expect(north.lengthMm).toBe(10000);
    expect(plan.merged).toEqual([
      { wall: south.key, sources: ["S", "S-face"], how: "layers" },
      { wall: north.key, sources: ["N1", "N2"], how: "pieces" },
    ].sort((a, b) => Number(a.wall.slice(1)) - Number(b.wall.slice(1))));
    expect(plan.openEnds).toEqual([]);
    expect(plan.regions).toHaveLength(2);
  });

  it("leaves out walls that can't bound a room on this floor, each with its reason", () => {
    const plan = planAnalyticalShell(
      [
        ...BLOCK,
        wall("finish", 200, 100, 4800, 100, 30),
        wall("low", 2000, 2000, 4000, 2000, 150, 0, 1100),
        wall("upstairs", 0, 0, 10000, 0, 200, 3600, 7200),
        wall("high", 6000, 2000, 9000, 2000, 150, 2400, 3000),
        wall("S", 0, 0, 10000, 0),
        { ...wall("bad", 0, 0, 1, 1), thicknessMm: Number.NaN },
      ],
      [],
      STOREY,
    );
    expect(plan.droppedWalls).toEqual([
      { globalId: "S", reason: "duplicate" },
      { globalId: "bad", reason: "not_a_number" },
      { globalId: "finish", reason: "thin" },
      { globalId: "high", reason: "above_floor" },
      { globalId: "low", reason: "low" },
      { globalId: "upstairs", reason: "other_level" },
    ]);
    expect(plan.walls).toHaveLength(5);
  });

  it("reports the ends that meet nothing when the walls don't close", () => {
    const plan = planAnalyticalShell(BLOCK.filter((w) => w.globalId !== "E"), [], STOREY);
    expect(plan.regions).toHaveLength(1);
    expect(plan.openEnds.map((e) => e.at)).toEqual(expect.arrayContaining([{ x: 10000, y: 0 }, { x: 10000, y: 6000 }]));
    expect(plan.openEnds).toHaveLength(2);
    expect(plan.openEnds.every((e) => e.nearestMm !== null && e.nearestMm > 1000)).toBe(true);
  });

  it("seats windows and doors on their walls: outside ones by default, every one when asked", () => {
    const openings = [
      opening("win-south", "window", 2500, 0, 1200, 900, 2100),
      opening("door-east", "door", 10000, 3000, 900, 0, 2100),
      opening("door-partition", "door", 5000, 3000, 900, 0, 2100),
      opening("win-upstairs", "window", 2500, 0, 1200, 4500, 5700),
      opening("void", "opening", 7000, 0, 600, 0, 2100),
      opening("win-overlap", "window", 3000, 0, 1200, 900, 2100),
      opening("win-nowhere", "window", 20000, 20000, 1200, 900, 2100),
    ];
    const plan = planAnalyticalShell(BLOCK, openings, STOREY);
    const south = byKey(plan.walls, "S");
    const east = byKey(plan.walls, "E");
    expect(plan.openings).toEqual([
      { key: "o1", wall: south.key, openingKind: "window", alongMm: 2500, widthMm: 1200, heightMm: 1200, sillMm: 900, exterior: true, side: -1, source: "win-south" },
      { key: "o2", wall: east.key, openingKind: "door", alongMm: 3000, widthMm: 900, heightMm: 2100, sillMm: 0, exterior: true, side: -1, source: "door-east" },
    ].sort((a, b) => Number(a.wall.slice(1)) - Number(b.wall.slice(1))).map((o, i) => ({ ...o, key: `o${i + 1}` })));
    expect(plan.droppedOpenings).toEqual([
      { globalId: "door-partition", reason: "interior" },
      { globalId: "void", reason: "plain_hole" },
      { globalId: "win-nowhere", reason: "no_wall" },
      { globalId: "win-overlap", reason: "overlaps" },
      { globalId: "win-upstairs", reason: "other_level" },
    ]);
    const all = planAnalyticalShell(BLOCK, openings, { ...STOREY, openings: "all" });
    expect(all.openings.map((o) => o.source).sort()).toEqual(["door-east", "door-partition", "win-south"]);
    expect(all.openings.find((o) => o.source === "door-partition")?.exterior).toBe(false);
    expect(planAnalyticalShell(BLOCK, openings, { ...STOREY, openings: "none" })).toMatchObject({ openings: [], droppedOpenings: [] });
  });

  it("gives the same plan whatever order the walls and openings come in", () => {
    const openings = [opening("a", "window", 2500, 0, 1200, 900, 2100), opening("b", "window", 7500, 6000, 1200, 900, 2100)];
    const plan = planAnalyticalShell(BLOCK, openings, STOREY);
    const again = planAnalyticalShell([...BLOCK].reverse(), [...openings].reverse(), STOREY);
    expect(again).toEqual(plan);
  });

  it("closes a block that is not square to the axes", () => {
    const turn = (x: number, y: number): [number, number] => {
      const a = (30 * Math.PI) / 180;
      return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
    };
    const walls = BLOCK.map((w) => wall(w.globalId, ...turn(w.start.x, w.start.y), ...turn(w.end.x, w.end.y), w.thicknessMm));
    const plan = planAnalyticalShell(walls, [], STOREY);
    expect(plan.openEnds).toEqual([]);
    expect(plan.regions).toHaveLength(2);
    expect(plan.regions.reduce((sum, r) => sum + r.areaM2, 0)).toBeCloseTo(60, 1);
    expect(plan.walls.filter((w) => w.exposure === "exterior")).toHaveLength(4);
  });

  it("treats a named open-air court as outside", () => {
    // A 12 m square with a 4 m court in the middle, joined to the outer walls by four spokes.
    const walls = [
      wall("o-s", 0, 0, 12000, 0),
      wall("o-e", 12000, 0, 12000, 12000),
      wall("o-n", 0, 12000, 12000, 12000),
      wall("o-w", 0, 0, 0, 12000),
      wall("c-s", 4000, 4000, 8000, 4000),
      wall("c-e", 8000, 4000, 8000, 8000),
      wall("c-n", 4000, 8000, 8000, 8000),
      wall("c-w", 4000, 4000, 4000, 8000),
      wall("k1", 0, 6000, 4000, 6000, 100),
      wall("k2", 8000, 6000, 12000, 6000, 100),
    ];
    const closed = planAnalyticalShell(walls, [], STOREY);
    expect(closed.regions).toHaveLength(3);
    expect(byKey(closed.walls, "c-s").exposure).toBe("interior");
    const open = planAnalyticalShell(walls, [], { ...STOREY, outdoors: [{ x: 6000, y: 6000 }] });
    expect(open.regions).toHaveLength(2);
    expect(byKey(open.walls, "c-s")).toMatchObject({ exposure: "exterior", exteriorSpans: [{ fromMm: 0, toMm: 4000, outside: "left" }] });
    expect(open.footprints).toHaveLength(1);
    expect(open.courts).toHaveLength(1);
    expect(open.courts[0]).toEqual(expect.arrayContaining([{ x: 4000, y: 4000 }, { x: 8000, y: 8000 }]));
  });
});

describe("matchShellSpaces", () => {
  const rooms = [
    { key: "west", outline: [{ x: 100, y: 100 }, { x: 4950, y: 100 }, { x: 4950, y: 5900 }, { x: 100, y: 5900 }] },
    { key: "east", outline: [{ x: 5050, y: 100 }, { x: 9900, y: 100 }, { x: 9900, y: 5900 }, { x: 5050, y: 5900 }] },
    { key: "shaft", outline: [{ x: 20000, y: 0 }, { x: 21000, y: 0 }, { x: 21000, y: 1000 }, { x: 20000, y: 1000 }] },
  ];

  it("pairs each linked room with the closed room it fits best", () => {
    const got = matchShellSpaces(rooms, [
      { globalId: "sp-east", box: [5050, 100, 0, 9900, 5900, 3000] },
      { globalId: "sp-west", polygon: [{ x: 100, y: 100 }, { x: 4950, y: 100 }, { x: 4950, y: 5900 }, { x: 100, y: 5900 }] },
    ]);
    expect(got.matched).toEqual([
      { space: "sp-east", room: "east", areaRatio: 1 },
      { space: "sp-west", room: "west", areaRatio: 1 },
    ]);
    expect(got.unassignedRooms).toEqual(["shaft"]);
    expect(got.shared).toEqual([]);
    expect(got.unmatched).toEqual([]);
  });

  it("keeps a concave footprint and excludes holes from both overlap and area", () => {
    const polygon = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 3000 }, { x: 3000, y: 3000 }, { x: 3000, y: 6000 }, { x: 0, y: 6000 }];
    const shaft = [{ x: 500, y: 500 }, { x: 1500, y: 500 }, { x: 1500, y: 1500 }, { x: 500, y: 1500 }];
    const notch = [{ x: 3000, y: 3000 }, { x: 6000, y: 3000 }, { x: 3000, y: 6000 }];
    const space = { globalId: "linked", polygon, holes: [shaft] };
    expect(matchShellSpaces([{ key: "room", outline: polygon }], [space]).matched).toEqual([{ space: "linked", room: "room", areaRatio: 1.038 }]);
    // Even a taken room inside the cutout or notch cannot count as shared.
    for (const outline of [shaft, notch]) {
      const got = matchShellSpaces([{ key: "other", outline }], [space, { globalId: "owner", polygon: outline }]);
      expect(got.shared).toEqual([]);
      expect(got.unmatched[0]?.space).toBe("linked");
    }
  });

  it("says which linked rooms share one closed room, and which none is at", () => {
    const got = matchShellSpaces(rooms, [
      { globalId: "a-large", box: [100, 100, 0, 4950, 3600, 3000] },
      { globalId: "b-small", box: [100, 3700, 0, 4950, 5900, 3000] },
      { globalId: "c-elsewhere", box: [30000, 0, 0, 34000, 4000, 3000] },
      { globalId: "d-point", at: { x: 7000, y: 3000 } },
    ]);
    expect(got.matched.map((m) => [m.space, m.room])).toEqual([["a-large", "west"], ["d-point", "east"]]);
    expect(got.matched[1]?.areaRatio).toBeNull();
    expect(got.shared).toEqual([{ space: "b-small", room: "west", with: "a-large" }]);
    expect(got.unmatched).toEqual([{ space: "c-elsewhere", at: { x: 32000, y: 2000 } }]);
  });
});

describe("analytical stand-in values", () => {
  it("marks a stand-in with one value, and nothing else counts", () => {
    expect(isAnalyticalStandIn({ values: { [ANALYTICAL_STAND_IN_KEY]: true } })).toBe(true);
    expect(isAnalyticalStandIn({ values: { [ANALYTICAL_STAND_IN_KEY]: "true" } })).toBe(false);
    expect(isAnalyticalStandIn({ values: {} })).toBe(false);
    expect(isAnalyticalStandIn({ id: "shell-w1" })).toBe(false);
    expect(isAnalyticalStandIn(undefined)).toBe(false);
  });

  it("records the linked source and reads it back", () => {
    const values = analyticalSourceValues("link-a", ["2O2Fr$t4X7Zf8NOew3FNr2", "1hOSvn6df7F8_7GcBWlRGQ"]);
    expect(values).toEqual({ [ANALYTICAL_SOURCE_MODEL_KEY]: "link-a", [ANALYTICAL_SOURCE_IDS_KEY]: "2O2Fr$t4X7Zf8NOew3FNr2 1hOSvn6df7F8_7GcBWlRGQ" });
    expect(analyticalSourceOf({ values })).toEqual({ linkedModelId: "link-a", globalIds: ["2O2Fr$t4X7Zf8NOew3FNr2", "1hOSvn6df7F8_7GcBWlRGQ"], more: 0 });
    expect(analyticalSourceOf({ values: {} })).toBeNull();
  });

  it("keeps as many source ids as one value holds and counts the rest", () => {
    const ids = Array.from({ length: 40 }, (_, i) => `GLOBALID-${String(i).padStart(13, "0")}`);
    const values = analyticalSourceValues("link-a", ids);
    const text = values[ANALYTICAL_SOURCE_IDS_KEY] as string;
    expect(text.length).toBeLessThanOrEqual(400);
    const read = analyticalSourceOf({ values });
    expect(read?.globalIds.length).toBeGreaterThan(10);
    expect((read?.globalIds.length ?? 0) + (read?.more ?? 0)).toBe(40);
    expect(read?.globalIds).toEqual(ids.slice(0, read?.globalIds.length));
  });
});
