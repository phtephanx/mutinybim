import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { scriptReadsSchema } from "@permitzip/bim-library";
import branchRegister from "../examples/branch-linked-register";
import linkedReceptacle from "../examples/linked-wall-receptacle";
import { executeCommand, lengthText, withUpgradePolicy, PARTS_LINKED_WALL_FACE_FEATURE, DEFAULT_SETTINGS, asRevision, type BimElement, type LinkedSurfaceSource, type ModelState } from "@permitzip/bim-kernel";
import {
  building,
  equipment,
  defineScript,
  kitDeclarations,
  modelSliceSchema,
  runScript,
  searchReference,
  sliceModel,
  sliceReader,
  units,
} from "../src";

function baseModel(): ModelState {
  const els = [
    { id: "L1", version: 1, authoredRev: {}, kind: "level", name: "Level 1", elevationMm: 0 },
    { id: "L2", version: 1, authoredRev: {}, kind: "level", name: "Level 2", elevationMm: 3600 },
  ] as unknown as BimElement[];
  return {
    modelId: "linked-script-test",
    revision: asRevision(1),
    elements: Object.fromEntries(els.map((e) => [e.id, e])),
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

const LINKED_SOURCES: readonly LinkedSurfaceSource[] = [
  {
    modelId: "arch-ifc-1",
    label: "Architectural.ifc",
    revision: "v3",
    elements: [
      {
        globalId: "w-1",
        name: "North Corridor Wall",
        ifcClass: "IfcWallStandardCase",
        kind: "wall",
        box: [0, 3880, 0, 8000, 4120, 3600],
        wallCuts: [{ zMm: 1200, segments: [0, 3900, 8000, 3900, 0, 4100, 8000, 4100] }],
      },
      {
        globalId: "w-2",
        name: "L2 Corridor Wall",
        ifcClass: "IfcWallStandardCase",
        kind: "wall",
        box: [0, 3900, 3600, 8000, 4100, 7200],
      },
      {
        globalId: "d-1",
        name: "Door 101",
        ifcClass: "IfcDoor",
        kind: "door",
        box: [2000, 3900, 0, 2900, 4100, 2100],
      },
      {
        globalId: "win-1",
        name: "Window 101",
        ifcClass: "IfcWindow",
        kind: "window",
        box: [5000, 3900, 900, 6500, 4100, 2100],
      },
      {
        globalId: "sp-1",
        name: "Exam Room 101",
        ifcClass: "IfcSpace",
        kind: "space",
        box: [0, 0, 0, 4000, 4000, 3000],
      },
      {
        globalId: "clg-1",
        name: "ACT Ceiling 9ft",
        ifcClass: "IfcCovering",
        kind: "covering",
        box: [0, 0, 2743, 8000, 4000, 2768],
      },
    ],
  },
];

describe("bim-script linked architectural geometry & wall-face snapping", () => {
  it("does not substitute a linked bounding box or another point for a missing mesh read", () => {
    const model = baseModel();
    const point = { xMm: 100, yMm: 200 };
    const slice = sliceModel(model, { linkedPoints: [point] }, [], [], {}, { linkedSources: LINKED_SOURCES });
    const reader = () => model;
    expect(sliceReader(slice, reader).linkedPointSamples()).toEqual([{ ...point, status: "unavailable", hits: [] }]);
    const mismatch = modelSliceSchema.parse({ ...slice, linkedSamples: [{ ...point, xMm: 300, status: "no_hit", hits: [] }] });
    expect(sliceReader(mismatch, reader).linkedPointSamples()[0]?.status).toBe("unavailable");
    expect(() => sliceReader(sliceModel(model, {}), reader).linkedPointSamples()).toThrow(/reads.linkedPoints/);
  });

  it("exposes linkedWalls, linkedOpenings, linkedSpaces, linkedElements, snapToLinkedWall, and surfacesAt through the slice", async () => {
    const model = baseModel();
    const script = defineScript({
      kind: "layout",
      reads: { levels: true, linked: true },
      parameters: {},
      run(ctx) {
        const l1WallsById = ctx.model.linkedWalls({ levelId: "L1" });
        const l1WallsByName = ctx.model.linkedWalls({ levelId: "Level 1" });
        const l2Walls = ctx.model.linkedWalls({ levelId: "L2" });
        const doors = ctx.model.linkedOpenings({ levelId: "L1", kind: "door" });
        const allOpenings = ctx.model.linkedOpenings({ levelId: "L1" });
        const spaces = ctx.model.linkedSpaces({ levelId: "L1" });
        const coverings = ctx.model.linkedElements({ levelId: "L1", ifcClass: "IfcCovering" });
        const snap = ctx.model.snapToLinkedWall({ x: 3000, y: 3650 }, { levelId: "L1", maxDistanceMm: 500 });
        const surfaces = building.surfacesAt(ctx, { at: { x: units.mm(2000), y: units.mm(2000) }, level: "L1" });

        ctx.report("linked_summary", {
          missingCut: ctx.model.snapToLinkedWall({ x: 3000, y: 3650 }, { cutZMm: 1300 }),
          l1WallIds: l1WallsById.map((w) => w.globalId),
          l1WallIdsByName: l1WallsByName.map((w) => w.globalId),
          l2WallIds: l2Walls.map((w) => w.globalId),
          doorIds: doors.map((d) => d.globalId),
          openingCount: allOpenings.length,
          spaceAreaM2: spaces[0]?.areaM2 ?? 0,
          footprintSource: spaces[0]?.footprintSource,
          coveringCount: coverings.length,
          snap: snap
            ? {
                host: snap.host,
                wallId: snap.wall.globalId,
                pointOnFace: snap.pointOnFace,
                normal: snap.normal,
                rotationDeg: snap.rotationDeg,
                distanceMm: snap.distanceMm,
              }
            : null,
          linkedCeilingMm: surfaces.ceiling?.elevationMm ?? null,
        });
      },
    });

    const slice = sliceModel(model, script.manifest.reads, [], [], {}, { linkedSources: LINKED_SOURCES });
    // Slice schema validation round-trips linkedSources cleanly
    const parsedSlice = modelSliceSchema.parse(slice);
    expect(parsedSlice.linkedSources).toHaveLength(1);

    const output = await runScript(script, { slice: parsedSlice, values: {}, scriptHash: "linked-geom-script-test" });
    expect(output.kind).toBe("edits");
    if (output.kind !== "edits") return;
    const report = output.report?.find((r) => r.label === "linked_summary")?.value as Record<string, unknown>;
    expect(report).toBeDefined();
    expect(report.missingCut).toBeNull();
    expect(report.l1WallIds).toEqual(["w-1"]);
    expect(report.l1WallIdsByName).toEqual(["w-1"]);
    expect(report.l2WallIds).toEqual(["w-2"]);
    expect(report.doorIds).toEqual(["d-1"]);
    expect(report.openingCount).toBe(2);
    expect(report.spaceAreaM2).toBeCloseTo(16, 3);
    expect(report.footprintSource).toBe("bounding_box");
    expect(report.coveringCount).toBe(1);
    expect(report.linkedCeilingMm).toBe(2743);

    const snap = report.snap as {
      wallId: string;
      pointOnFace: { x: number; y: number };
      normal: { x: number; y: number };
      rotationDeg: number;
      distanceMm: number;
    };
    expect(snap).not.toBeNull();
    expect(snap).toMatchObject({ host: { kind: "linked_wall_face", linkedModelId: "arch-ifc-1", globalId: "w-1", stationMm: 3000, side: -1 } });
    expect(snap.wallId).toBe("w-1");
    expect(snap.pointOnFace).toEqual({ x: 3000, y: 3900 });
    expect(snap.normal.x).toBeCloseTo(0, 5);
    expect(snap.normal.y).toBeCloseTo(-1, 5);
    expect(snap.distanceMm).toBeCloseTo(250, 1);
    // +Y rotated by rotationDeg points into room along (0, -1)
    const rad = (snap.rotationDeg * Math.PI) / 180;
    expect(-Math.sin(rad)).toBeCloseTo(0, 5);
    expect(Math.cos(rad)).toBeCloseTo(-1, 5);
  });

  it("keeps linked area and footprint source together through serialized BIMScript reads", async () => {
    const script = defineScript({
      kind: "layout",
      reads: { levels: true, linked: true },
      parameters: {},
      run(ctx) {
        const spaces = ctx.model.linkedSpaces({ modelId: "arch-ifc-1", levelId: "L1" });
        ctx.report("rooms", spaces.map(({ globalId, footprintSource, areaM2 }) => ({ globalId, footprintSource, areaM2 })));
      },
    });
    const room = { name: "Room", ifcClass: "IfcSpace", kind: "space", box: [0, 0, 0, 4000, 3000, 3000] as const };
    const linkedSources = [{ ...LINKED_SOURCES[0]!, elements: [
      { ...room, globalId: "triangular", hull: [0, 0, 0, 3000, 4000, 0] },
      { ...room, globalId: "collapsed", hull: [0, 0, 2000, 0, 4000, 0] },
    ] }];
    const slice = sliceModel(baseModel(), script.manifest.reads, [], [], {}, { linkedSources });
    const output = await runScript(script, {
      slice: modelSliceSchema.parse(JSON.parse(JSON.stringify(slice))), values: {}, scriptHash: "linked-space-source",
    });
    expect(output).toMatchObject({ kind: "edits", report: [{ label: "rooms", value: [
      { globalId: "triangular", footprintSource: "hull", areaM2: 6 },
      { globalId: "collapsed", footprintSource: "bounding_box", areaM2: 12 },
    ] }] });
  });

  it("carries what the linked file states through a serialized slice, and still reads an index without it", async () => {
    const script = defineScript({
      kind: "layout",
      reads: { levels: true, linked: true },
      parameters: {},
      run(ctx) {
        ctx.report("rooms", ctx.model.linkedSpaces({ levelId: "L1" }).map(({ globalId, number, name, storey, occupancyType, occupants, footprintSource, areaM2, polygon, holes }) => ({
          globalId, number: number ?? null, name, storey: storey ?? null, occupancyType: occupancyType ?? null, occupants: occupants ?? null,
          footprintSource, areaM2, corners: polygon.length, holes: holes?.length ?? 0,
        })));
        ctx.report("walls", ctx.model.linkedWalls({ levelId: "L1" }).map(({ globalId, name, typeName, isExternal, uValueWPerM2K }) => ({
          globalId, name, typeName: typeName ?? null, isExternal: isExternal ?? null, uValueWPerM2K: uValueWPerM2K ?? null,
        })));
        ctx.report("openings", ctx.model.linkedOpenings({ levelId: "L1" }).map(({ globalId, typeName, isExternal, uValueWPerM2K, shgc, hostGlobalId, hostSource }) => ({
          globalId, typeName: typeName ?? null, isExternal: isExternal ?? null, uValueWPerM2K: uValueWPerM2K ?? null, shgc: shgc ?? null,
          hostGlobalId: hostGlobalId ?? null, hostSource: hostSource ?? null,
        })));
        ctx.report("elements", ctx.model.linkedElements({ kind: "window" }).map(({ globalId, name, typeName, hostGlobalId }) => ({ globalId, name, typeName: typeName ?? null, hostGlobalId: hostGlobalId ?? null })));
      },
    });
    const stated: LinkedSurfaceSource = { modelId: "arch-stated", label: "Stated.ifc", elements: [
      { globalId: "w-ext", name: "Basic Wall:Exterior:1", ifcClass: "IFCWALL", kind: "wall", box: [0, -200, 0, 6000, 0, 3000], typeName: "Exterior", isExternal: true, uValueWPerM2K: 0.35 },
      { globalId: "win", name: "Fixed:1", ifcClass: "IFCWINDOW", kind: "window", box: [1000, -150, 900, 2200, -50, 2400], typeName: "Fixed", isExternal: true, uValueWPerM2K: 1.8, shgc: 0.4, hostGlobalId: "w-ext" },
      // No stated wall: the one whose plan box holds its centre is offered, marked as a reading from geometry.
      { globalId: "door", name: "IFCDOOR", ifcClass: "IFCDOOR", kind: "door", box: [3000, -150, 0, 3900, -50, 2100] },
      {
        globalId: "room", name: "Classroom", number: "101", ifcClass: "IFCSPACE", kind: "space", box: [0, 0, 0, 6000, 6000, 3000], storey: "Level 1",
        occupancyType: "Education", occupants: 24, footprintSource: "mesh",
        footprint: [0, 0, 6000, 0, 6000, 3000, 3000, 3000, 3000, 6000, 0, 6000], footprintHoles: [[1000, 1000, 1000, 2000, 2000, 2000, 2000, 1000]],
      },
    ] };
    const run = async (source: LinkedSurfaceSource) => {
      const slice = sliceModel(baseModel(), script.manifest.reads, [], [], {}, { linkedSources: [source] });
      const output = await runScript(script, { slice: modelSliceSchema.parse(JSON.parse(JSON.stringify(slice))), values: {}, scriptHash: "linked-stated" });
      if (output.kind !== "edits") throw new Error("expected a report");
      return Object.fromEntries((output.report ?? []).map((entry) => [entry.label, entry.value]));
    };
    expect(await run(stated)).toEqual({
      rooms: [{ globalId: "room", number: "101", name: "Classroom", storey: "Level 1", occupancyType: "Education", occupants: 24, footprintSource: "mesh", areaM2: 26, corners: 6, holes: 1 }],
      walls: [{ globalId: "w-ext", name: "Basic Wall:Exterior:1", typeName: "Exterior", isExternal: true, uValueWPerM2K: 0.35 }],
      openings: [
        { globalId: "win", typeName: "Fixed", isExternal: true, uValueWPerM2K: 1.8, shgc: 0.4, hostGlobalId: "w-ext", hostSource: "ifc" },
        { globalId: "door", typeName: null, isExternal: null, uValueWPerM2K: null, shgc: null, hostGlobalId: "w-ext", hostSource: "geometry" },
      ],
      elements: [{ globalId: "win", name: "Fixed:1", typeName: "Fixed", hostGlobalId: "w-ext" }],
    });
    // The same link as an older host indexed it: the class for a name and a box, nothing else.
    const older: LinkedSurfaceSource = { ...stated, elements: stated.elements.map(({ globalId, ifcClass, kind, box }) => ({ globalId, ifcClass, kind, box, name: ifcClass })) };
    expect(await run(older)).toEqual({
      rooms: [{ globalId: "room", number: null, name: "IFCSPACE", storey: null, occupancyType: null, occupants: null, footprintSource: "bounding_box", areaM2: 36, corners: 4, holes: 0 }],
      walls: [{ globalId: "w-ext", name: "IFCWALL", typeName: null, isExternal: null, uValueWPerM2K: null }],
      openings: [
        { globalId: "win", typeName: null, isExternal: null, uValueWPerM2K: null, shgc: null, hostGlobalId: "w-ext", hostSource: "geometry" },
        { globalId: "door", typeName: null, isExternal: null, uValueWPerM2K: null, shgc: null, hostGlobalId: "w-ext", hostSource: "geometry" },
      ],
      elements: [{ globalId: "win", name: "IFCWINDOW", typeName: null, hostGlobalId: null }],
    });
    // A footprint the slice cannot hold is refused at the boundary, never trimmed to something else.
    const tooLong = { ...stated.elements[3]!, footprint: Array.from({ length: 130 }, (_, i) => i) };
    expect(modelSliceSchema.shape.linkedSources.safeParse([{ ...stated, elements: [tooLong] }]).success).toBe(false);
  });

  it("rehosts a batch on the named IFC instance, preserving marks, heights, IDs and finish side", async () => {
    installFirstPartyAddOns();
    const script = defineScript({
      kind: "layout",
      reads: { levels: true, linked: true, kinds: ["part", "part_type"] },
      parameters: {},
      run(ctx) {
        const ids = [3650, 4300].map((y, i) => equipment.place(ctx, {
          type: "builtin:duplex-receptacle@1", level: "L1", mark: `R-${i}`, height: units.mm(450),
          at: { x: units.mm(3000 + i * 500), y: units.mm(y) },
        }).id);
        const seats = equipment.hostOnLinkedWall(ctx, ids, { linkedModelId: "studio", maxDistance: units.mm(250) });
        ctx.report("seats", { ids, seats });
      },
    });
    const linkedSources = [
      { ...LINKED_SOURCES[0]!, linkId: "other", elements: [{ ...LINKED_SOURCES[0]!.elements[0]!, wallCuts: [], box: [0, 3620, 0, 8000, 3720, 3600] as const }] },
      { ...LINKED_SOURCES[0]!, linkId: "studio" },
    ];
    let model = baseModel();
    const slice = sliceModel(model, script.manifest.reads, [], [PARTS_LINKED_WALL_FACE_FEATURE], {}, { linkedSources });
    const out = await runScript(script, { slice: modelSliceSchema.parse(slice), values: {}, scriptHash: "ifc-wall" });
    if (out.kind !== "edits") throw new Error("expected two hosted devices");
    const { ids, seats } = out.report![0]!.value as { ids: string[]; seats: unknown[] };
    expect(seats).toMatchObject([
      { partId: ids[0], linkedModelId: "studio", globalId: "w-1", distanceMm: 250, side: -1 },
      { partId: ids[1], linkedModelId: "studio", globalId: "w-1", distanceMm: 200, side: 1 },
    ]);
    for (const batch of out.batches) {
      const result = withUpgradePolicy(() => true, () => executeCommand(model, batch));
      if (!result.ok) throw new Error(result.error.message);
      model = result.model;
    }
    for (const [i, id] of ids.entries()) {
      expect(model.elements[id]).toMatchObject({
        id, mark: `R-${i}`, offsetMm: 450, position: { x: 3000 + i * 500, y: i ? 4100 : 3900 }, rotationDeg: i ? 0 : 180,
        host: { kind: "linked_wall_face", linkedModelId: "studio", globalId: "w-1", stationMm: 3000 + i * 500 },
      });
    }
  });

  it.each([
    ["other", undefined, 500], ["studio", "w-2", 500], ["studio", "w-1", 249], ["arch-ifc-1", undefined, 500],
  ] as const)("refuses a missing instance, wrong storey, excessive distance or file ID (%s, %s, %i)", async (linkedModelId, globalId, distance) => {
    installFirstPartyAddOns();
    const script = defineScript({
      kind: "layout", reads: { levels: true, linked: true, kinds: ["part", "part_type"] }, parameters: {},
      run(ctx) {
        const part = equipment.place(ctx, { level: "L1", type: "builtin:duplex-receptacle@1", at: { x: units.mm(3000), y: units.mm(3650) }, height: units.mm(450) });
        equipment.hostOnLinkedWall(ctx, part.id, { linkedModelId, ...(globalId ? { globalId } : {}), maxDistance: units.mm(distance) });
      },
    });
    const linkedSources = LINKED_SOURCES.map(source => ({ ...source, linkId: "studio" }));
    for (const unitSystem of ["imperial", "metric"] as const) {
      const model = { ...baseModel(), settings: { ...DEFAULT_SETTINGS, unitSystem } };
      const slice = sliceModel(model, script.manifest.reads, [], [PARTS_LINKED_WALL_FACE_FEATURE], {}, { linkedSources });
      await expect(runScript(script, { slice, values: {}, scriptHash: "ifc-wall-missing" })).rejects.toThrow(
        `No linked wall face in "${linkedModelId}" within ${lengthText(distance, unitSystem)} of`,
      );
    }
  });

  it("commits the linked duplex example with a stable wall identity and exact cut placement", async () => {
    installFirstPartyAddOns();
    let model = baseModel();
    const linkedSources = LINKED_SOURCES.map(source => ({ ...source, linkId: "architect" }));
    const slice = sliceModel(model, linkedReceptacle.manifest.reads, [], [PARTS_LINKED_WALL_FACE_FEATURE], {}, { linkedSources });
    const output = await runScript(linkedReceptacle, { slice: modelSliceSchema.parse(slice), values: {}, scriptHash: "linked-duplex" });
    if (output.kind !== "edits") throw new Error("expected edits");
    for (const batch of output.batches) {
      const result = withUpgradePolicy(() => true, () => executeCommand(model, batch));
      if (!result.ok) throw new Error(result.error.message);
      model = result.model;
    }
    const part = Object.values(model.elements).find(e => e.kind === "part");
    expect(part).toMatchObject({
      typeId: "builtin:duplex-receptacle@1", position: { x: 2000, y: 4100 }, rotationDeg: 0,
      host: { kind: "linked_wall_face", linkedModelId: "architect", globalId: "w-1", stationMm: 2000, side: 1 },
    });
  });

  it("hosts the branch register example on the linked wall and reports the branch and the revisions it read", async () => {
    installFirstPartyAddOns();
    let model = baseModel();
    const revision = `sha384:${"a".repeat(96)}`;
    const linkedSources = LINKED_SOURCES.map(source => ({ ...source, linkId: "architect", revision }));
    // A branch made from another branch: the slice a host hands a script that runs there.
    const branch = { id: "rooms", name: "Mechanical rooms", state: "open" as const, baseRevision: 1, parentId: "mechanical" };
    const slice = sliceModel(model, branchRegister.manifest.reads, [], [PARTS_LINKED_WALL_FACE_FEATURE], {}, { linkedSources, branch, branches: [branch] });
    const output = await runScript(branchRegister, { slice: modelSliceSchema.parse(slice), values: {}, scriptHash: "branch-register" });
    if (output.kind !== "edits") throw new Error("expected edits");
    for (const batch of output.batches) {
      const result = withUpgradePolicy(() => true, () => executeCommand(model, batch));
      if (!result.ok) throw new Error(result.error.message);
      model = result.model;
    }
    const part = Object.values(model.elements).find(e => e.kind === "part");
    expect(part).toMatchObject({
      typeId: "builtin:sidewall-register-10x6@1", position: { x: 6000, y: 4100 },
      host: { kind: "linked_wall_face", linkedModelId: "architect", globalId: "w-1", stationMm: 6000, side: 1 },
    });
    expect(output.report).toMatchObject([{ label: "Linked wall", value: {
      branch: "Mechanical rooms", partId: part?.id, globalId: "w-1", stationMm: 6000, linkedRevisions: [revision],
    } }]);
    // On Main the same script names Main and hosts the same part.
    const onMain = await runScript(branchRegister, {
      slice: modelSliceSchema.parse(sliceModel(baseModel(), branchRegister.manifest.reads, [], [PARTS_LINKED_WALL_FACE_FEATURE], {}, { linkedSources, branch: null, branches: [] })),
      values: {}, scriptHash: "branch-register",
    });
    expect(onMain).toMatchObject({ kind: "edits", report: [{ value: { branch: "Main", globalId: "w-1", stationMm: 6000 } }] });
  });

  it("accepts a tagged digest or the hosted 64 hex digits as a linked revision pin, and nothing weaker", () => {
    const reads = (linkedRevisions: string[]) => scriptReadsSchema.safeParse({ linked: true, linkedRevisions }).success;
    expect(reads(["a".repeat(64)])).toBe(true);
    expect(reads([`sha384:${"a".repeat(96)}`, `sha512:${"b".repeat(128)}`, `sha256:${"c".repeat(64)}`])).toBe(true);
    for (const weak of ["a".repeat(63), `sha1:${"a".repeat(40)}`, `md5:${"a".repeat(32)}`, `sha384:${"a".repeat(64)}`, "v3", ""]) expect(reads([weak])).toBe(false);
    expect(reads([])).toBe(false);
  });

  it("documents ctx.model.linked* and snapToLinkedWall in reference search and kitDeclarations()", () => {
    expect(searchReference("linkedPointSamples", 1)[0]?.name).toBe("ctx.model.linkedPointSamples");
    expect(searchReference("roof slope", 5).map(hit => hit.name)).toContain("ctx.model.linkedPointSamples");
    const hits = searchReference("linked", 25);
    const names = hits.map((h) => h.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "ctx.model.linkedWalls",
        "ctx.model.linkedOpenings",
        "ctx.model.linkedSpaces",
        "ctx.model.linkedElements",
        "ctx.model.snapToLinkedWall",
      ]),
    );

    const dts = kitDeclarations();
    expect(dts).toContain("linkedPointSamples(): readonly LinkedPointSample[]");
    // The fallbacks stay named; a room's own outline ("mesh" and its kin) is named ahead of them, and the list is open.
    expect(dts).toContain('readonly footprintSource: "mesh" | "profile" | "boundary" | "outline" | "hull" | "bounding_box" | (string & {})');
    expect(dts).toContain("readonly number?: string;");
    expect(dts).toContain("readonly hostGlobalId?: string;");
    expect(dts).toContain('readonly hostSource?: "ifc" | "geometry";');
    expect(searchReference("room number and name from the architect's IFC", 3).map((hit) => hit.name)).toContain("ctx.model.linkedSpaces");
    expect(searchReference("is the linked wall external", 3).map((hit) => hit.name)).toContain("ctx.model.linkedWalls");
    expect(searchReference("which wall hosts a linked window", 3).map((hit) => hit.name)).toContain("ctx.model.linkedOpenings");
    expect(dts).toContain("linkedSpaces(filter?: LinkedSpacesFilter): readonly LinkedSpace[]");
    expect(dts).toContain("linkedWalls(filter?: LinkedWallsFilter): readonly LinkedWallSegment[]");
    expect(dts).toContain("snapToLinkedWall(point: { readonly x: number; readonly y: number }, opts?: LinkedWallSnapScriptOptions): LinkedWallSnap | null");
  });
});
