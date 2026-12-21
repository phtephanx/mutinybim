import {
  extractLinkedOpenings,
  linkedIfcKind,
  summarizeLinkedModels,
  linkedPlanFrame,
  extractLinkedSpaces,
  extractLinkedWalls,
  snapToLinkedWallFace,
  wallFaceFrame,
  linkedWallFrame,
  resolveLinkedWallHost,
  partHostSchema,
  type LinkedSurfaceSource,
} from "../src";

test("IFC occurrence aliases match the walls and openings extracted from a class-only index", () => {
  const classes = ["IfcWallElementedCase", "IfcDoorStandardCase", "IfcOpeningStandardCase", "IfcWindowStandardCase", "IfcWallType", "IfcSpaceHeater"];
  expect(classes.map(linkedIfcKind)).toEqual(["wall", "door", "opening", "window", "other", "other"]);
  const sources: LinkedSurfaceSource[] = [{
    modelId: "shell", label: "Shell",
    elements: classes.map(ifcClass => ({
      ifcClass, globalId: ifcClass, name: ifcClass, kind: "other", box: [0, 0, 0, 2000, 100, 2100] as const,
    })),
  }];
  expect(extractLinkedWalls(sources)).toHaveLength(1);
  expect(extractLinkedOpenings(sources)).toHaveLength(3);
  expect(summarizeLinkedModels(sources, {})).toMatchObject([{ wallCount: 1, openingCount: 3, spaceCount: 0 }]);
});

function rotatedRectHull(
  cx: number,
  cy: number,
  lengthMm: number,
  thicknessMm: number,
  angleDeg: number,
): { readonly hull: readonly number[]; readonly box: readonly [number, number, number, number, number, number] } {
  const rad = (angleDeg * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const nx = -uy;
  const ny = ux;
  const hl = lengthMm / 2;
  const ht = thicknessMm / 2;
  const corners = [
    { x: cx - ux * hl - nx * ht, y: cy - uy * hl - ny * ht },
    { x: cx + ux * hl - nx * ht, y: cy + uy * hl - ny * ht },
    { x: cx + ux * hl + nx * ht, y: cy + uy * hl + ny * ht },
    { x: cx - ux * hl + nx * ht, y: cy - uy * hl + ny * ht },
  ];
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  return {
    hull: corners.flatMap((c) => [c.x, c.y]),
    box: [Math.min(...xs), Math.min(...ys), 0, Math.max(...xs), Math.max(...ys), 3000],
  };
}

const ARCH_SOURCE: LinkedSurfaceSource = {
  modelId: "arch-1",
  label: "Architecture.ifc",
  revision: "rev-1",
  elements: [
    // Level 1 horizontal south wall (0..6000 along X, y in [-100, 100], z in [0, 3600])
    {
      globalId: "w-l1-south",
      name: "Exterior Wall South",
      ifcClass: "IfcWallStandardCase",
      kind: "wall",
      box: [0, -100, 0, 6000, 100, 3600],
    },
    // Level 1 vertical east wall (x in [5900, 6100], y in [0, 4000], z in [0, 3600])
    {
      globalId: "w-l1-east",
      name: "Exterior Wall East",
      ifcClass: "IfcWall",
      kind: "wall",
      box: [5900, 0, 0, 6100, 4000, 3600],
    },
    // Level 2 horizontal wall (z in [3600, 7200])
    {
      globalId: "w-l2-south",
      name: "L2 South Wall",
      ifcClass: "IfcCurtainWall",
      kind: "curtain_wall",
      box: [0, -100, 3600, 6000, 100, 7200],
    },
    // Level 1 door (width 900, z in [0, 2100])
    {
      globalId: "d-l1-101",
      name: "Entry Door 101",
      ifcClass: "IfcDoor",
      kind: "door",
      box: [1000, -100, 0, 1900, 100, 2100],
    },
    // Level 1 window (sill at 900 mm, head at 2100 mm)
    {
      globalId: "win-l1-101",
      name: "South Window W1",
      ifcClass: "IfcWindow",
      kind: "window",
      box: [3000, -100, 900, 4500, 100, 2100],
    },
    // Level 1 wall opening
    {
      globalId: "op-l1-101",
      name: "Pass-Through Opening",
      ifcClass: "IfcOpeningElement",
      kind: "opening",
      box: [5900, 1500, 1000, 6100, 2700, 2200],
    },
    // Level 2 window (sill at 4500 mm, head at 5700 mm)
    {
      globalId: "win-l2-201",
      name: "L2 Window W2",
      ifcClass: "IfcWindow",
      kind: "window",
      box: [3000, -100, 4500, 4500, 100, 5700],
    },
    // Level 1 space (6m x 4m = 24 m2)
    {
      globalId: "sp-l1-101",
      name: "Office 101",
      ifcClass: "IfcSpace",
      kind: "space",
      box: [0, 0, 0, 6000, 4000, 3000],
    },
    // Level 2 space with explicit clockwise hull (should normalize CCW and compute 12 m2)
    {
      globalId: "sp-l2-201",
      name: "Conference 201",
      ifcClass: "IfcSpace",
      kind: "space",
      box: [0, 0, 3600, 4000, 3000, 6600],
      hull: [0, 0, 0, 3000, 4000, 3000, 4000, 0],
    },
    // Non-wall/non-opening slab element (should not appear in walls/openings/spaces)
    {
      globalId: "slab-l1",
      name: "L1 Slab",
      ifcClass: "IfcSlab",
      kind: "slab",
      box: [0, 0, -200, 6000, 4000, 0],
    },
  ],
};

describe("linked architectural geometry extraction & wall-face snapping", () => {
  it("uses the cut rather than the oversized hull and rebinds the same face after an IFC update", () => {
    const walls = (y: number) => extractLinkedWalls([{ modelId: "link", label: "IFC", elements: [{
      globalId: "a", name: "Wall", kind: "wall", ifcClass: "IFCWALL",
      box: [0, y - 140, 0, 5000, y + 140, 3000],
      wallCuts: [{ zMm: 1200, segments: [5000, y + 95.5, 0, y + 95.5, 0, y - 95, 5000, y - 95] }],
    }] }], { cutZMm: 1200 });
    const hit = snapToLinkedWallFace({ x: 1250, y: 130 }, walls(0))!;
    expect(hit.pointOnFace).toEqual({ x: 1250, y: 95.5 });
    const host = partHostSchema.parse(JSON.parse(JSON.stringify(hit.host)));
    if (host.kind !== "linked_wall_face") throw new Error("lost host");
    const next = resolveLinkedWallHost(host, walls(500))!;
    expect(linkedWallFrame(next).position).toEqual({ x: 1250, y: 595.5 });
    expect(resolveLinkedWallHost(host, [])).toBeNull();
  });

  it("extracts walls by elevation, excluding lower-storey walls ending at the upper floor", () => {
    const l1Walls = extractLinkedWalls([ARCH_SOURCE], { elevationMm: 0 });
    expect(l1Walls.map((w) => w.globalId)).toEqual(["w-l1-south", "w-l1-east"]);

    const south = l1Walls[0]!;
    expect(south.lengthMm).toBe(6000);
    expect(south.thicknessMm).toBe(200);
    expect(south.baseMm).toBe(0);
    expect(south.topMm).toBe(3600);
    expect(Math.hypot(south.unitDir.x, south.unitDir.y)).toBeCloseTo(1, 5);
    expect(south.unitDir.x * south.normalLeft.x + south.unitDir.y * south.normalLeft.y).toBeCloseTo(0, 5);

    const l2Walls = extractLinkedWalls([ARCH_SOURCE], { elevationMm: 3600 });
    expect(l2Walls.map((w) => w.globalId)).toEqual(["w-l2-south"]);
  });

  it("extracts rotated wall centerlines and thicknesses from convex plan hulls", () => {
    const diag = rotatedRectHull(2000, 2000, 4000, 200, 45);
    const source: LinkedSurfaceSource = {
      modelId: "arch-diag",
      label: "Diag.ifc",
      elements: [
        {
          globalId: "w-diag",
          name: "Diagonal Partition",
          ifcClass: "IfcWall",
          kind: "wall",
          box: diag.box,
          hull: diag.hull,
        },
      ],
    };
    const [wall] = extractLinkedWalls([source]);
    expect(wall).toBeDefined();
    expect(wall!.lengthMm).toBeCloseTo(4000, 0);
    expect(wall!.thicknessMm).toBeCloseTo(200, 0);
    expect(Math.abs(wall!.unitDir.x)).toBeCloseTo(Math.SQRT1_2, 3);
    expect(Math.abs(wall!.unitDir.y)).toBeCloseTo(Math.SQRT1_2, 3);
  });

  it("extracts doors, windows (including elevated sills on the level), and openings with kind filter", () => {
    const l1All = extractLinkedOpenings([ARCH_SOURCE], { elevationMm: 0 });
    expect(l1All.map((o) => [o.globalId, o.openingKind])).toEqual([
      ["d-l1-101", "door"],
      ["win-l1-101", "window"],
      ["op-l1-101", "opening"],
    ]);
    expect(l1All[0]!.widthMm).toBe(900);
    expect(l1All[0]!.center).toEqual({ x: 1450, y: 0 });
    expect(l1All[1]!.widthMm).toBe(1500);

    const l1Doors = extractLinkedOpenings([ARCH_SOURCE], { elevationMm: 0, kind: "door" });
    expect(l1Doors.map((o) => o.globalId)).toEqual(["d-l1-101"]);

    const l2Openings = extractLinkedOpenings([ARCH_SOURCE], { elevationMm: 3600 });
    expect(l2Openings.map((o) => o.globalId)).toEqual(["win-l2-201"]);
  });

  it("extracts spaces with CCW polygons and areas in m2", () => {
    const l1Spaces = extractLinkedSpaces([ARCH_SOURCE], { elevationMm: 0 });
    expect(l1Spaces).toHaveLength(1);
    expect(l1Spaces[0]!.name).toBe("Office 101");
    expect(l1Spaces[0]!.areaM2).toBeCloseTo(24, 3);
    expect(l1Spaces[0]!.polygon).toHaveLength(4);
    expect(l1Spaces[0]!.footprintSource).toBe("bounding_box");

    const l2Spaces = extractLinkedSpaces([ARCH_SOURCE], { elevationMm: 3600 });
    expect(l2Spaces).toHaveLength(1);
    expect(l2Spaces[0]!.name).toBe("Conference 201");
    expect(l2Spaces[0]!.areaM2).toBeCloseTo(12, 3);
    expect(l2Spaces[0]!.footprintSource).toBe("hull");
  });

  it("reports which footprint produced the area when a linked space has too few hull points", () => {
    const room = {
      globalId: "room", name: "Room", ifcClass: "IfcSpace", kind: "space",
      box: [0, 0, 0, 4000, 3000, 3000] as const,
    };
    const spaces = extractLinkedSpaces([{ ...ARCH_SOURCE, elements: [
      { ...room, hull: [0, 0, 4000, 0, 0, 3000] },
      { ...room, globalId: "short", hull: [0, 0, 4000, 0] },
    ] }]);
    expect(spaces).toMatchObject([
      { footprintSource: "hull", areaM2: 6 },
      { footprintSource: "bounding_box", areaM2: 12 },
    ]);
  });

  it("does not treat an incomplete, collapsed or self-crossing footprint as a measured hull", () => {
    const invalid = [
      [0, 0, 4000, 0, 0, 3000, 7],                   // odd coordinate
      [0, 0, 4000, 0, NaN, 3000, 0, 3000],          // deleting a pair would invent a triangle
      [0, 0, 2000, 0, 4000, 0],                    // collinear
      [0, 0, 4000, 0, 0, 0],                       // two distinct points
      [0, 0, 4000, 0, 4000, 0.0001],               // collapses at script precision
      [0, 0, 4000, 3000, 0, 3000, 2000, 0],        // unequal lobes, nonzero signed area
    ];
    const elements = invalid.map((hull, i) => ({
      globalId: String(i), name: "Linked room", ifcClass: "IfcSpace", kind: "space",
      box: [0, 0, 0, 4000, 3000, 3000] as const, hull,
    }));
    const spaces = extractLinkedSpaces([{ ...ARCH_SOURCE, elements }]);
    expect(spaces).toHaveLength(invalid.length);
    for (const room of spaces) {
      expect(room).toMatchObject({ footprintSource: "bounding_box", areaM2: 12 });
      expect(room.polygon).toEqual([{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }]);
    }
  });

  it("preserves closed concave outlines and measures from a local origin at survey coordinates", () => {
    const offset = 10_000_000_000;
    const room = {
      name: "Linked room", ifcClass: "IfcSpace", kind: "space",
      box: [offset, offset, 0, offset + 4000, offset + 3000, 3000] as const,
    };
    const hull = [0, 0, 0, 3000, 1000, 3000, 1000, 1000, 4000, 1000, 4000, 0, 0, 0].map((v) => v + offset);
    const spaces = extractLinkedSpaces([{ ...ARCH_SOURCE, elements: [
      { ...room, globalId: "notched", hull }, { ...room, globalId: "bounds" },
    ] }]);
    expect(spaces).toMatchObject([
      { footprintSource: "hull", areaM2: 6 }, { footprintSource: "bounding_box", areaM2: 12 },
    ]);
    expect(spaces[0]?.polygon[1]).toEqual({ x: offset + 4000, y: offset });
    expect(spaces[0]?.polygon).toContainEqual({ x: offset + 1000, y: offset + 1000 });
  });

  it("omits unusable bounds instead of returning non-finite or zero-area fallback spaces", () => {
    const room = { name: "Room", ifcClass: "IfcSpace", kind: "space" };
    expect(extractLinkedSpaces([{ ...ARCH_SOURCE, elements: [
      { ...room, globalId: "flat", box: [0, 0, 0, 0, 3000, 3000] },
      { ...room, globalId: "below-report-precision", box: [0, 0, 0, 2, 4, 3000] },
      { ...room, globalId: "reversed", box: [4000, 3000, 0, 0, 0, 3000] },
      { ...room, globalId: "missing", box: [0, 0, 0, Infinity, 3000, 3000] },
      { ...room, globalId: "overflow", box: [0, 0, 0, 1e300, 1e300, 3000] },
    ] }])).toEqual([]);
  });

  it("snaps points flush to linked wall finish faces with +Y outward rotation matching native wallFaceFrame", () => {
    const walls = extractLinkedWalls([ARCH_SOURCE], { elevationMm: 0 });

    // Probe inside room north of the south wall (y = 350 -> snaps to y = +100 face, normal = (0, +1))
    const snapNorth = snapToLinkedWallFace({ x: 2500, y: 350 }, walls, { maxDistanceMm: 500 });
    expect(snapNorth).not.toBeNull();
    expect(snapNorth!.wall.globalId).toBe("w-l1-south");
    expect(snapNorth!.pointOnFace).toEqual({ x: 2500, y: 100 });
    expect(snapNorth!.normal.x).toBeCloseTo(0, 5);
    expect(snapNorth!.normal.y).toBeCloseTo(1, 5);
    expect(snapNorth!.distanceMm).toBeCloseTo(250, 1);

    // Local +Y vector (0, 1) rotated CCW by rotationDeg must match snap.normal
    const radN = (snapNorth!.rotationDeg * Math.PI) / 180;
    expect(-Math.sin(radN)).toBeCloseTo(snapNorth!.normal.x, 5);
    expect(Math.cos(radN)).toBeCloseTo(snapNorth!.normal.y, 5);

    // Matches native kernel wallFaceFrame identically
    const nativeFrame = wallFaceFrame(
      { start: snapNorth!.wall.start, end: snapNorth!.wall.end, thickness: snapNorth!.wall.thicknessMm },
      snapNorth!.stationMm,
      snapNorth!.side,
    );
    expect(snapNorth!.pointOnFace).toEqual(nativeFrame.position);
    expect(snapNorth!.rotationDeg).toBe(nativeFrame.rotationDeg);

    // Probe south of the south wall (y = -300 -> snaps to y = -100 face, normal = (0, -1), +Y faces south)
    const snapSouth = snapToLinkedWallFace({ x: 2500, y: -300 }, walls, { maxDistanceMm: 500 });
    expect(snapSouth).not.toBeNull();
    expect(snapSouth!.pointOnFace).toEqual({ x: 2500, y: -100 });
    expect(snapSouth!.normal.y).toBeCloseTo(-1, 5);
    const radS = (snapSouth!.rotationDeg * Math.PI) / 180;
    expect(-Math.sin(radS)).toBeCloseTo(0, 5);
    expect(Math.cos(radS)).toBeCloseTo(-1, 5);

    // Probe inside room west of east wall (x = 5700, y = 2000 -> snaps to x = 5900 face, normal = (-1, 0))
    const snapWestOfEast = snapToLinkedWallFace({ x: 5700, y: 2000 }, walls, { maxDistanceMm: 500 });
    expect(snapWestOfEast).not.toBeNull();
    expect(snapWestOfEast!.wall.globalId).toBe("w-l1-east");
    expect(snapWestOfEast!.pointOnFace).toEqual({ x: 5900, y: 2000 });
    expect(snapWestOfEast!.normal.x).toBeCloseTo(-1, 5);
    expect(snapWestOfEast!.normal.y).toBeCloseTo(0, 5);
    const radW = (snapWestOfEast!.rotationDeg * Math.PI) / 180;
    expect(-Math.sin(radW)).toBeCloseTo(-1, 5);
    expect(Math.cos(radW)).toBeCloseTo(0, 5);

    // preferRoomSidePoint forces the room-facing side even when probe sits slightly on the opposite side
    const snapForced = snapToLinkedWallFace({ x: 2500, y: -20 }, walls, {
      maxDistanceMm: 500,
      preferRoomSidePoint: { x: 2500, y: 2000 },
    });
    expect(snapForced).not.toBeNull();
    expect(snapForced!.pointOnFace).toEqual({ x: 2500, y: 100 });
    expect(snapForced!.normal.y).toBeCloseTo(1, 5);

    // Out of maxDistanceMm range returns null
    const snapFar = snapToLinkedWallFace({ x: 2500, y: 2000 }, walls, { maxDistanceMm: 300 });
    expect(snapFar).toBeNull();
  });
});

describe("linked finish stations across IFC revisions", () => {
  function partitions(spans: number[][], shift = 0) {
    const segments = spans.flatMap(([a, b]) => [a! + shift, 100, b! + shift, 100, b! + shift, -100, a! + shift, -100]);
    return extractLinkedWalls([{ modelId: "arch", label: "Studio", elements: [{
      globalId: "divider", name: "Partition", kind: "wall", ifcClass: "IFCWALL",
      box: [shift, -150, 0, shift + 6000, 150, 3000], wallCuts: [{ zMm: 1200, segments }],
    }] }], { cutZMm: 1200 });
  }

  it("keeps the wall station through split, resize, translation, reversal and merge", () => {
    const full = partitions([[0, 6000]]);
    const split = partitions([[0, 2000], [3000, 6000]]);
    const original = snapToLinkedWallFace({ x: 4000, y: 110 }, full)!.host;
    const next = resolveLinkedWallHost({ ...original, faceOffsetMm: 15 }, split)!;
    expect(linkedWallFrame(next).position).toEqual({ x: 4000, y: 115 });
    expect(next.stationMm).toBe(1000);
    const resized = partitions([[0, 2000], [3500, 6000]], 500);
    const revised = resolveLinkedWallHost(next, resized)!;
    expect(linkedWallFrame(revised).position).toEqual({ x: 4500, y: 115 });
    const wall = full[0]!;
    const reversed = { ...wall, start: wall.end, end: wall.start, unitDir: { x: -1, y: 0 }, normalLeft: { x: 0, y: -1 } };
    expect(linkedWallFrame(resolveLinkedWallHost(revised, [reversed])!).position).toEqual({ x: 4000, y: 115 });
    expect(linkedWallFrame(resolveLinkedWallHost(next, full)!).position).toEqual({ x: 4000, y: 115 });
  });

  it("does not move the wall origin to a jamb when the opening starts at the wall end", () => {
    const wall = partitions([[0, 6000]]);
    const hit = snapToLinkedWallFace({ x: 4000, y: 100 }, wall)!;
    const gap = snapToLinkedWallFace({ x: 500, y: 100 }, wall)!;
    const revised = partitions([[1000, 6000]]);
    expect(linkedWallFrame(resolveLinkedWallHost(hit.host, revised)!).position).toEqual({ x: 4000, y: 100 });
    expect(resolveLinkedWallHost(gap.host, revised)).toBeNull();
    const shifted = partitions([[1000, 6000]], 500);
    expect(linkedWallFrame(resolveLinkedWallHost(hit.host, shifted)!).position).toEqual({ x: 4500, y: 100 });
  });

  it("uses the full rotated footprint for stations without offering a finish in the opening", () => {
    // Unit axis (0.8, 0.6), with a 100 mm half thickness. The first metre is open.
    const walls = extractLinkedWalls([{ modelId: "arch", label: "Studio", elements: [{
      globalId: "rotated", name: "Partition", kind: "wall", ifcClass: "IFCWALL",
      box: [-60, -80, 0, 4860, 3680, 3000], hull: [-60, 80, 4740, 3680, 4860, 3520, 60, -80],
      wallCuts: [{ zMm: 1200, segments: [740, 680, 4740, 3680, 4860, 3520, 860, 520] }],
    }] }], { cutZMm: 1200 });
    expect(walls[0]?.lengthMm).toBeCloseTo(6000, 1);
    expect(snapToLinkedWallFace({ x: 340, y: 380 }, walls, { maxDistanceMm: 100 })).toBeNull();
  });

  it("leaves a station in a new opening unresolved instead of moving to the jamb", () => {
    const hit = snapToLinkedWallFace({ x: 2500, y: 100 }, partitions([[0, 6000]]))!;
    expect(resolveLinkedWallHost(hit.host, partitions([[0, 2000], [3000, 6000]]))).toBeNull();
  });

  it("requires the requested mesh elevation even when the bounding box spans it", () => {
    const source: LinkedSurfaceSource = { modelId: "a", label: "A", elements: [{
      globalId: "wall", name: "Wall", kind: "wall", ifcClass: "IFCWALL", box: [0, -150, 0, 6000, 150, 3000],
      wallCuts: [{ zMm: 1200, segments: [0, 100, 6000, 100, 0, -100, 6000, -100] }],
    }] };
    expect(extractLinkedWalls([source], { cutZMm: 1200 })).toHaveLength(1);
    expect(extractLinkedWalls([source], { cutZMm: 1300 })).toEqual([]);
    expect(extractLinkedWalls([source], { elevationMm: 0 })).toHaveLength(1);
  });
});

it.each([0, 37, 90, 143])("preserves the shared footprint frame at %d degrees", (angle) => {
  const shape = rotatedRectHull(6100, -1250, 915, 150, angle);
  const el = { globalId: "window", ifcClass: "IfcWindow", name: "W-1", kind: "window", ...shape };
  const frame = linkedPlanFrame(el)!;
  const [opening] = extractLinkedOpenings([{ modelId: "link", label: "Link", elements: [el] }]);
  expect(frame.center.x).toBeCloseTo(6100, 6);
  expect(frame.center.y).toBeCloseTo(-1250, 6);
  expect(frame.lengthMm).toBeCloseTo(915, 6);
  expect(frame.thicknessMm).toBeCloseTo(150, 6);
  const rad = angle * Math.PI / 180;
  expect(Math.abs(Math.cos(rad) * frame.unitDir.x + Math.sin(rad) * frame.unitDir.y)).toBeCloseTo(1, 8);
  expect(opening).toMatchObject({ center: { x: 6100, y: -1250 }, widthMm: 915 });
});

describe("what a linked file states reaches the reader", () => {
  const box = [0, 0, 0, 6000, 6000, 3000] as const;
  const L = [0, 0, 6000, 0, 6000, 3000, 3000, 3000, 3000, 6000, 0, 6000];
  const room = { globalId: "room", name: "Classroom", number: "101", ifcClass: "IFCSPACE", kind: "space", box };
  const source = (elements: LinkedSurfaceSource["elements"]): LinkedSurfaceSource[] => [{ modelId: "arch", label: "Architect", elements }];

  it("measures a room from its own outline and names it, where the box gave 36 m2 and the class name", () => {
    const [named] = extractLinkedSpaces(source([{ ...room, footprint: L, footprintSource: "mesh", storey: "Level 1", occupancyType: "Education", occupants: 24, isExternal: true }]));
    expect(named).toMatchObject({
      name: "Classroom", number: "101", storey: "Level 1", occupancyType: "Education", occupants: 24, isExternal: true,
      footprintSource: "mesh", areaM2: 27,
    });
    expect(named!.polygon).toHaveLength(6);
    expect(named!.holes).toBeUndefined();
    // The same room from an index built before outlines were read: still readable, and it says its area is the box's.
    const [older] = extractLinkedSpaces(source([{ globalId: "room", name: "IFCSPACE", ifcClass: "IFCSPACE", kind: "space", box }]));
    expect(older).toMatchObject({ name: "IFCSPACE", footprintSource: "bounding_box", areaM2: 36 });
    expect(older).not.toHaveProperty("number");
    expect(older).not.toHaveProperty("isExternal");
  });

  it("winds a clockwise outline counter-clockwise, leaves a hole out of the area and names a source it was not told", () => {
    const clockwise = [0, 6000, 6000, 6000, 6000, 0, 0, 0];
    const [ring] = extractLinkedSpaces(source([{ ...room, footprint: clockwise, footprintHoles: [[2000, 2000, 4000, 2000, 4000, 4000, 2000, 4000]] }]));
    expect(ring).toMatchObject({ footprintSource: "outline", areaM2: 32 });
    expect(ring!.polygon[0]).toEqual({ x: 0, y: 0 });
    expect(ring!.holes).toEqual([[{ x: 2000, y: 4000 }, { x: 4000, y: 4000 }, { x: 4000, y: 2000 }, { x: 2000, y: 2000 }]]);
    // A host's own word for where the outline came from is kept.
    expect(extractLinkedSpaces(source([{ ...room, footprint: L, footprintSource: "profile" }]))[0]!.footprintSource).toBe("profile");
  });

  it("falls back to the hull, then the box, when any ring of the outline is unusable", () => {
    const bad: (readonly number[])[] = [
      [0, 0, 6000, 0, 6000],                                  // an odd count
      [0, 0, 6000, 6000, 6000, 0, 0, 6000],                   // crosses itself
      [0, 0, 6000, 0, Number.NaN, 3000],                      // not a number
      [0, 0, 3000, 0, 6000, 0],                               // no area
    ];
    for (const footprint of bad) {
      expect(extractLinkedSpaces(source([{ ...room, footprint, footprintSource: "mesh" }]))[0]).toMatchObject({ footprintSource: "bounding_box", areaM2: 36 });
    }
    // One unreadable hole would overstate the floor, so the whole outline goes.
    expect(extractLinkedSpaces(source([{ ...room, footprint: L, footprintHoles: [[1000, 1000, 2000, 1000]] }]))[0]).toMatchObject({ footprintSource: "bounding_box" });
    expect(extractLinkedSpaces(source([{ ...room, footprint: [0, 0, 6000, 0, 6000], hull: [0, 0, 6000, 0, 0, 6000] }]))[0]).toMatchObject({ footprintSource: "hull", areaM2: 18 });
  });

  const exterior = { globalId: "w-ext", name: "Basic Wall:Exterior:1", typeName: "Exterior", ifcClass: "IFCWALL", kind: "wall", box: [0, -300, 0, 6000, 0, 3000] as const, isExternal: true, uValueWPerM2K: 0.35 };
  const partition = { globalId: "w-int", name: "IFCWALL", ifcClass: "IFCWALL", kind: "wall", box: [3000, 2950, 0, 6000, 3050, 3000] as const };

  it("carries a wall's name, type, exterior flag and U-value, and leaves out what the file did not state", () => {
    const walls = extractLinkedWalls(source([exterior, partition, { ...partition, globalId: "w-bad", uValueWPerM2K: -1 }]));
    expect(walls[0]).toMatchObject({ name: "Basic Wall:Exterior:1", typeName: "Exterior", isExternal: true, uValueWPerM2K: 0.35 });
    for (const wall of walls.slice(1)) {
      expect(wall).not.toHaveProperty("isExternal");
      expect(wall).not.toHaveProperty("uValueWPerM2K");
      expect(wall).not.toHaveProperty("typeName");
    }
  });

  it("names an opening's wall from the file's relation, else from the plan box that holds it, and says which", () => {
    const window = { globalId: "win", name: "Fixed:1200", ifcClass: "IFCWINDOW", kind: "window", box: [1000, -200, 900, 2200, -100, 2400] as const, isExternal: true, uValueWPerM2K: 1.8, shgc: 0.4 };
    const door = { globalId: "door", name: "IFCDOOR", ifcClass: "IFCDOOR", kind: "door", box: [4000, 2980, 0, 4900, 3020, 2100] as const };
    const stray = { ...door, globalId: "stray", box: [20_000, 20_000, 0, 20_900, 20_040, 2100] as const };
    // A long wall passing the door's centre a storey up is not its host; neither is a wide one when a tight one fits.
    const above = { ...partition, globalId: "w-above", box: [3000, 2950, 3000, 6000, 3050, 6000] as const };
    const slabEdge = { ...partition, globalId: "w-wide", box: [0, 0, 0, 6000, 6000, 3000] as const };
    const openings = extractLinkedOpenings(source([exterior, partition, above, slabEdge, { ...window, hostGlobalId: "w-ext" }, door, stray]));
    expect(openings.map(({ globalId, hostGlobalId, hostSource }) => ({ globalId, hostGlobalId, hostSource }))).toEqual([
      { globalId: "win", hostGlobalId: "w-ext", hostSource: "ifc" },
      { globalId: "door", hostGlobalId: "w-int", hostSource: "geometry" },
      { globalId: "stray", hostGlobalId: undefined, hostSource: undefined },
    ]);
    expect(openings[0]).toMatchObject({ name: "Fixed:1200", isExternal: true, uValueWPerM2K: 1.8, shgc: 0.4 });
    expect(openings[2]).not.toHaveProperty("hostGlobalId");
  });

  it("finds hosts through a plan grid, so 4,000 openings on 4,000 walls do not compare each with each", () => {
    const elements: LinkedSurfaceSource["elements"][number][] = [];
    for (let i = 0; i < 4000; i++) {
      const x = (i % 100) * 8000, y = Math.floor(i / 100) * 8000;
      elements.push({ globalId: `w${i}`, name: "IFCWALL", ifcClass: "IFCWALL", kind: "wall", box: [x, y - 100, 0, x + 6000, y + 100, 3000] });
      elements.push({ globalId: `d${i}`, name: "IFCDOOR", ifcClass: "IFCDOOR", kind: "door", box: [x + 1000, y - 20, 0, x + 1900, y + 20, 2100] });
    }
    const started = performance.now();
    const openings = extractLinkedOpenings(source(elements));
    const elapsed = performance.now() - started;
    expect(openings).toHaveLength(4000);
    expect(openings.every((o, i) => o.hostGlobalId === `w${i}` && o.hostSource === "geometry")).toBe(true);
    // Each with each is 16 million box tests; the grid reads one cell an opening. Loose enough for a busy CI machine.
    expect(elapsed).toBeLessThan(1500);
  });
});
