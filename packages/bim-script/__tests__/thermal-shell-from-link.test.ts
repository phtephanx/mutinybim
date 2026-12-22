/**
 * building.thermalShellFromLink: a model whose architecture is only a linked
 * IFC gets a native analytical shell, so loads and the energy model have
 * rooms to read.
 *
 * The synthetic link is one school wing, 12 m by 8 m, drawn the way an
 * exported model draws it: 300 mm outside walls that stop at each other's
 * faces, a 100 mm facing 40 mm clear of the south wall, a 150 mm corridor
 * wall, a 120 mm partition between two classrooms, a 50 mm screen that
 * splits the east classroom, 30 mm furring, and a parapet on the roof.
 */
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { SERVER_FEATURES } from "@permitzip/bim-sync";
import { ANALYTICAL_SOURCE_IDS_KEY, ANALYTICAL_SOURCE_MODEL_KEY, ANALYTICAL_STAND_IN_KEY, DEFAULT_SETTINGS, asRevision, executeCommand, withUpgradePolicy, type BimElement, type LinkedSurfaceSource, type ModelState } from "@permitzip/bim-kernel";
import { building, checks, defineScript, kitDeclarations, modelSliceSchema, runScript, searchReference, sliceModel, thermal, units, type ThermalShellResult } from "../src";

function baseModel(): ModelState {
  const els = [
    { id: "L1", version: 1, authoredRev: {}, kind: "level", name: "Level 1", elevationMm: 0 },
    { id: "RF", version: 1, authoredRev: {}, kind: "level", name: "Roof", elevationMm: 3300, buildingStory: false },
  ] as unknown as BimElement[];
  return { modelId: "thermal-shell-test", revision: asRevision(1), elements: Object.fromEntries(els.map((e) => [e.id, e])), connections: [], settings: DEFAULT_SETTINGS };
}

const el = (globalId: string, kind: "wall" | "door" | "window" | "space", name: string, box: [number, number, number, number, number, number]) => ({ globalId, name, ifcClass: kind === "wall" ? "IfcWall" : kind === "door" ? "IfcDoor" : kind === "window" ? "IfcWindow" : "IfcSpace", kind, box });

const WING: LinkedSurfaceSource = {
  modelId: "arch-ifc",
  label: "Synthetic school wing.ifc",
  revision: "v1",
  elements: [
    el("w-south", "wall", "Outside wall", [0, -150, 0, 12000, 150, 3300]),
    el("w-south-face", "wall", "Facing", [0, -290, 0, 12000, -190, 3300]),
    el("w-north", "wall", "Outside wall", [0, 7850, 0, 12000, 8150, 3300]),
    el("w-west", "wall", "Outside wall", [-150, 150, 0, 150, 7850, 3300]),
    el("w-east", "wall", "Outside wall", [11850, 150, 0, 12150, 7850, 3300]),
    el("w-corridor", "wall", "Corridor wall", [150, 4925, 0, 11850, 5075, 3300]),
    el("w-partition", "wall", "Partition", [5940, 150, 0, 6060, 4925, 3300]),
    el("w-screen", "wall", "Screen", [8975, 150, 0, 9025, 4925, 3300]),
    el("w-furring", "wall", "Furring", [150, 150, 0, 180, 4925, 3300]),
    el("w-parapet", "wall", "Parapet", [0, -150, 3300, 12000, 150, 4000]),
    el("win-101", "window", "Window", [2000, -150, 900, 3500, 150, 2100]),
    el("win-102", "window", "Window", [8000, -150, 900, 9500, 150, 2100]),
    el("door-101", "door", "Classroom door", [2500, 4925, 0, 3400, 5075, 2100]),
    el("door-exit", "door", "Exit door", [11850, 6000, 0, 12150, 6900, 2100]),
    el("sp-101", "space", "101 Classroom", [150, 150, 0, 5940, 4925, 3000]),
    el("sp-102", "space", "102 Classroom", [6060, 150, 0, 8975, 4925, 3000]),
    el("sp-103", "space", "Storage 103", [9025, 150, 0, 11850, 4925, 3000]),
    el("sp-100", "space", "Corridor 100", [150, 5075, 0, 11850, 7850, 3000]),
  ],
};

const READS = { levels: true, kinds: ["wall", "space", "opening", "slab", "architecture.roof", "site", "run_segment", "run_fitting"] };

async function run(script: ReturnType<typeof defineScript>, model: ModelState, linkedSources: readonly LinkedSurfaceSource[] = [WING]) {
  const slice = sliceModel(model, script.manifest.reads, [], SERVER_FEATURES, {}, { linkedSources });
  const output = await runScript(script, { slice: modelSliceSchema.parse(slice), values: {}, scriptHash: "thermal-shell-test" });
  let next = model;
  if (output.kind === "edits") {
    for (const batch of output.batches) {
      const done = withUpgradePolicy(() => true, () => executeCommand(next, batch));
      if (!done.ok) throw new Error(done.error.message);
      next = done.model;
    }
  }
  const report = (label: string): unknown => (output as { report?: ReadonlyArray<{ label: string; value: unknown }> }).report?.find((r) => r.label === label)?.value;
  return { output, model: next, report };
}

const shellScript = (spec: Partial<Parameters<typeof building.thermalShellFromLink>[1]> = {}) =>
  defineScript({
    kind: "layout",
    reads: READS,
    parameters: {},
    run(ctx) {
      const shell = building.thermalShellFromLink(ctx, { level: "Level 1", id: "shell", ...spec });
      ctx.report("shell", shell);
      ctx.report("spaces", (building.spaceBoundaries(ctx) as { readonly spaces: readonly unknown[] }).spaces.length);
      const ep = thermal.compileEpJson(ctx);
      ctx.report("ep", { valid: ep.summary.valid, counts: ep.summary.counts });
    },
  });

beforeAll(() => installFirstPartyAddOns());

describe("building.thermalShellFromLink", () => {
  it("draws a closed shell from the link and compiles a valid energy model", async () => {
    const { model, report } = await run(shellScript(), baseModel());
    const shell = report("shell") as ThermalShellResult;
    expect(shell.summary).toMatchObject({
      level: "L1",
      linkedModelId: "arch-ifc",
      heightMm: 3300,
      linked: { walls: 9, openings: 4, spaces: 4 },
      made: { walls: 6, exteriorWalls: 4, openings: 3, spaces: 3, floors: 1, roofs: 1 },
      dropped: { walls: { thin: 2 }, openings: { interior: 1 } },
      mergedWalls: 1,
      openEnds: 0,
      notClosed: 0,
      shared: 1,
      unassignedRooms: 0,
    });
    expect(report("spaces")).toBe(3);
    expect(report("ep")).toMatchObject({ valid: true, counts: { zones: 3, fenestrations: 3 } });

    // Every wall is a stand-in that names the linked walls it came from.
    const walls = Object.values(model.elements).filter((e) => e.kind === "wall");
    expect(walls).toHaveLength(6);
    for (const w of walls) expect(w).toMatchObject({ values: { [ANALYTICAL_STAND_IN_KEY]: true, [ANALYTICAL_SOURCE_MODEL_KEY]: "arch-ifc" } });
    const south = shell.walls.find((w) => w.sources.includes("w-south"));
    expect(south).toMatchObject({ exposure: "exterior", sources: ["w-south", "w-south-face"], thicknessMm: 440 });
    expect(model.elements[south!.id]).toMatchObject({ values: { [ANALYTICAL_SOURCE_IDS_KEY]: "w-south w-south-face" } });
    expect(shell.merged).toEqual([{ wall: south!.id, sources: ["w-south", "w-south-face"], how: "layers" }]);
    expect(shell.snapped.length).toBeGreaterThanOrEqual(8);

    // What was left out, each with its reason in words.
    expect(shell.dropped.walls).toEqual([
      { globalId: "w-furring", reason: "thin", why: "thinner than the smallest wall kept" },
      { globalId: "w-screen", reason: "thin", why: "thinner than the smallest wall kept" },
    ]);
    expect(shell.dropped.openings).toEqual([{ globalId: "door-101", reason: "interior", why: "in a wall between two rooms" }]);

    // Rooms carry the linked name, number and GlobalId; areas match the link.
    expect(shell.spaces.map((s) => [s.source, s.number, s.name])).toEqual([
      ["sp-100", "100", "Corridor"],
      ["sp-101", "101", "Classroom"],
      ["sp-102", "102", "Classroom"],
    ]);
    const room101 = shell.spaces.find((s) => s.source === "sp-101")!;
    expect(room101.areaRatio).toBeGreaterThan(0.97);
    expect(room101.areaRatio).toBeLessThan(1.03);
    expect(model.elements[room101.id]).toMatchObject({ kind: "space", number: "101", name: "Classroom", values: { [ANALYTICAL_SOURCE_MODEL_KEY]: "arch-ifc", [ANALYTICAL_SOURCE_IDS_KEY]: "sp-101" } });
    // The 50 mm screen was left out, so two linked rooms are one traced room: said, not hidden.
    expect(shell.shared).toEqual([{ source: "sp-103", name: "Storage 103", space: shell.spaces.find((s) => s.source === "sp-102")!.id, with: "sp-102" }]);
    expect(shell.summary.review.join(" ")).toMatch(/shares a space/);

    // Windows and the exit door sit in outside walls; floor on the level, roof on the roof datum.
    expect(shell.openings.map((o) => [o.source, o.kind, o.exterior]).sort()).toEqual([["door-exit", "door", true], ["win-101", "window", true], ["win-102", "window", true]]);
    expect(model.elements[shell.floors[0]!]).toMatchObject({ kind: "slab", values: { [ANALYTICAL_STAND_IN_KEY]: true } });
    expect(model.elements[shell.roofs[0]!]).toMatchObject({ kind: "architecture.roof", values: { [ANALYTICAL_STAND_IN_KEY]: true } });
    expect(JSON.stringify(shell.summary).length).toBeLessThan(2000);
  });

  it("leaves the named open-air court out of both the roof and floor", async () => {
    const wall = (id: string, x: number, y: number, x2: number, y2: number) =>
      el(id, "wall", "Wall", [x - (x === x2 ? 100 : 0), y - (y === y2 ? 100 : 0), 0, x2 + (x === x2 ? 100 : 0), y2 + (y === y2 ? 100 : 0), 3300]);
    const square = (id: string, a: number, b: number) => [
      wall(id + "-S", a, a, b, a), wall(id + "-E", b, a, b, b), wall(id + "-N", a, b, b, b), wall(id + "-W", a, a, a, b),
    ];
    const source = { ...WING, elements: [
      ...square("outside", 0, 12000), ...square("court", 4000, 8000),
      wall("west", 0, 6000, 4000, 6000), wall("east", 8000, 6000, 12000, 6000),
    ] };
    const script = defineScript({
      kind: "layout", reads: READS, parameters: {},
      run(ctx) {
        const shell = building.thermalShellFromLink(ctx, { level: "L1", spaces: false, outdoors: [{ x: units.m(6), y: units.m(6) }] });
        for (const id of [...shell.floors, ...shell.roofs]) {
          const area = building.planArea(ctx, id);
          ctx.report(area.kind, { openings: area.holes.length, net: units.in_(area.netArea, "m2") });
        }
      },
    });
    const { report } = await run(script, baseModel(), [source]);
    const plan = { openings: 1, net: 12 * 12 - 4 * 4 };
    expect(report("slab")).toEqual(plan);
    expect(report("architecture.roof")).toEqual(plan);
  });

  it("keeps a mesh room's number and net area while flagging the wall-based approximation", async () => {
    const link = { ...WING, elements: WING.elements.map((e) => e.globalId === "sp-101" ? {
      ...e, name: "Physics", number: "A2.05", footprintSource: "mesh",
      footprint: [150, 150, 5940, 150, 5940, 4925, 150, 4925],
      footprintHoles: [[510, 510, 510, 1510, 1510, 1510, 1510, 510]],
    } : e) };
    const { model, report } = await run(shellScript(), baseModel(), [link]);
    const shell = report("shell") as ThermalShellResult;
    const room = shell.spaces.find((s) => s.source === "sp-101");
    expect(room).toMatchObject({ number: "A2.05", name: "Physics", areaRatio: 1.038 });
    expect(model.elements[room!.id]).toMatchObject({ values: { [ANALYTICAL_STAND_IN_KEY]: true, [ANALYTICAL_SOURCE_IDS_KEY]: "sp-101" } });
    expect(shell.summary.review.join(" ")).toContain("Verify shafts and courts");
    expect(shell.summary.review.join(" ")).toContain("bounding box");
    expect(report("ep")).toMatchObject({ valid: true, counts: { zones: 3 } });
  });

  it("keeps the thin screen when asked, so every linked room gets its own space", async () => {
    const { report } = await run(shellScript({ minWallThickness: units.mm(40) }), baseModel());
    const shell = report("shell") as ThermalShellResult;
    expect(shell.summary.made).toMatchObject({ walls: 7, spaces: 4 });
    expect(shell.shared).toEqual([]);
    expect(shell.spaces.find((s) => s.source === "sp-103")).toMatchObject({ number: "103", name: "Storage" });
    expect(report("ep")).toMatchObject({ valid: true, counts: { zones: 4 } });
  });

  it("gives the same ids and geometry on every run", async () => {
    const a = await run(shellScript(), baseModel());
    const b = await run(shellScript(), baseModel());
    expect(b.report("shell")).toEqual(a.report("shell"));
    expect(b.model.elements).toEqual(a.model.elements);
  });

  it("uses only one placement for walls, openings and rooms when two links share a model id", async () => {
    const copies = [
      { ...WING, linkId: "wing-a" },
      { ...WING, linkId: "wing-b", elements: WING.elements.filter((e) => e.globalId !== "win-102" && e.globalId !== "sp-103") },
    ];
    await expect(run(shellScript({ linkedModelId: WING.modelId }), baseModel(), copies)).rejects.toThrow(/wing-a.*wing-b.*unique linkedModelId/);
    const { report } = await run(shellScript({ linkedModelId: "wing-b" }), baseModel(), copies);
    expect((report("shell") as ThermalShellResult).summary).toMatchObject({
      linkedModelId: "wing-b", linked: { walls: 9, openings: 3, spaces: 3 }, made: { walls: 6, openings: 2, spaces: 3 },
    });
    expect(report("ep")).toMatchObject({ valid: true, counts: { zones: 3, fenestrations: 2 } });
  });

  it("checks declared ids and every supplied row while preserving a file id distinct from its placement", async () => {
    const reader = defineScript({
      kind: "report", reads: { levels: true }, parameters: {},
      run(ctx) {
        const levelId = "L1";
        ctx.report("linked", {
          linkedModelId: WING.modelId,
          walls: ctx.model.linkedWalls({ levelId }),
          openings: ctx.model.linkedOpenings({ levelId }),
          spaces: ctx.model.linkedSpaces({ levelId }),
        });
      },
    });
    const link = { ...WING, linkId: "wing-a" };
    const linked = (await run(reader, baseModel(), [link])).report("linked") as NonNullable<Parameters<typeof building.thermalShellFromLink>[1]["linked"]>;
    expect(linked.openings?.[0]).toMatchObject({ linkedModelId: WING.modelId, linkedPlacementId: "wing-a" });
    const result = await run(shellScript({ linked, linkedModelId: "wing-a" }), baseModel(), []);
    expect((result.report("shell") as ThermalShellResult).summary).toMatchObject({ linkedModelId: "wing-a", linked: { walls: 9, openings: 4, spaces: 4 } });
    await expect(run(shellScript({ linked, linkedModelId: "other" }), baseModel(), [])).rejects.toThrow(/inconsistent linked ids/);
    await expect(run(shellScript({ linked: { ...linked, linkedModelId: "other" } }), baseModel(), [])).rejects.toThrow(/inconsistent linked ids/);
    for (const key of ["walls", "openings", "spaces"] as const) {
      const rows = linked[key]!.map((row, i) => i ? row : { ...row, [key === "walls" ? "linkedModelId" : "linkedPlacementId"]: "wing-b" });
      await expect(run(shellScript({ linked: { ...linked, [key]: rows } }), baseModel(), [])).rejects.toThrow(/inconsistent linked ids/);
    }
    await expect(run(shellScript(), baseModel(), [WING, WING])).rejects.toThrow(/multiple placements/);
  });

  it("takes the linked arrays as data when the run can't read the link", async () => {
    // A report script where the link is readable hands the arrays over.
    const reader = defineScript({
      kind: "report",
      reads: { levels: true },
      parameters: {},
      run(ctx) {
        const pick = <T extends { globalId: string }>(rows: readonly T[], keys: readonly (keyof T)[]) => rows.map((r) => Object.fromEntries(keys.map((k) => [k, r[k]])));
        ctx.report("linked", {
          linkedModelId: ctx.model.linkedWalls({ levelId: "L1" })[0]?.linkedModelId,
          walls: pick(ctx.model.linkedWalls({ levelId: "L1" }), ["globalId", "start", "end", "thicknessMm", "baseMm", "topMm"]),
          openings: pick(ctx.model.linkedOpenings({ levelId: "L1" }), ["globalId", "openingKind", "center", "widthMm", "baseMm", "topMm"]),
          spaces: pick(ctx.model.linkedSpaces({ levelId: "L1" }), ["globalId", "name", "box"]),
        });
      },
    });
    const linked = (await run(reader, baseModel())).report("linked") as NonNullable<Parameters<typeof building.thermalShellFromLink>[1]["linked"]>;
    expect(linked.walls).toHaveLength(9);
    const fromData = await run(shellScript({ linked }), baseModel(), []);
    const fromLink = await run(shellScript(), baseModel());
    expect(fromData.report("shell")).toEqual(fromLink.report("shell"));
    expect(fromData.report("ep")).toMatchObject({ valid: true, counts: { zones: 3 } });
  });

  it("reports linked rooms whose walls don't close instead of skipping them", async () => {
    const open: LinkedSurfaceSource = { ...WING, elements: WING.elements.filter((e) => e.globalId !== "w-east") };
    const { report } = await run(shellScript(), baseModel(), [open]);
    const shell = report("shell") as ThermalShellResult;
    expect(shell.summary.made.spaces).toBe(1);
    expect(shell.spaces.map((s) => s.source)).toEqual(["sp-101"]);
    expect(shell.notClosed.map((n) => n.source).sort()).toEqual(["sp-100", "sp-102", "sp-103"]);
    for (const n of shell.notClosed) expect(n.why).toMatch(/\w/);
    expect(shell.openEnds.length).toBeGreaterThanOrEqual(3);
    expect(shell.summary.review.join(" ")).toMatch(/no space: see notClosed/);
  });

  it("does not hard-clash a pipe in a stand-in wall, and still clashes one in a real wall", async () => {
    const script = defineScript({
      kind: "layout",
      reads: READS,
      parameters: {},
      run(ctx) {
        const shell = building.thermalShellFromLink(ctx, { level: "Level 1", id: "shell", spaces: false, floor: false, roof: false });
        const corridor = shell.walls.find((w) => w.sources.includes("w-corridor"))!.id;
        building.wall(ctx, { id: "real", level: "Level 1", from: { x: units.mm(20000), y: units.mm(0) }, to: { x: units.mm(26000), y: units.mm(0) }, thickness: units.mm(200), height: units.mm(3300) });
        const pipe = (idPrefix: string, x: number, y: number) =>
          ctx.edit({ type: "route_run", idPrefix, levelId: "L1", domain: "pipe", size: { shape: "pipe", nominalMm: 25.4, material: "copper" }, elevationMm: 1000, system: { id: "sys-cw", kind: "domestic_cold_water", name: "Cold water" }, points: [{ x, y: y - 900 }, { x, y: y + 900 }] } as never);
        pipe("pipe-shell", 7500, 5000);
        pipe("pipe-real", 23000, 0);
        const hard = checks.clashes(ctx, { onlyRules: ["clash-hard", "clash-soft", "penetration"], scope: "all" });
        ctx.report("clashes", hard.map((f) => ({ rule: f.rule, ids: f.elementIds })));
        ctx.report("corridor", corridor);
      },
    });
    const { report } = await run(script, baseModel());
    const clashes = report("clashes") as Array<{ rule: string; ids: string[] }>;
    const corridor = report("corridor") as string;
    // No finding names a stand-in. The pipe is still found once against the linked wall itself: the solid that is built.
    expect(clashes.filter((c) => c.ids.some((id) => id.startsWith("shell-")))).toEqual([]);
    expect(corridor).toMatch(/^shell-w/);
    expect(clashes.filter((c) => c.ids.some((id) => id.startsWith("pipe-shell")))).toEqual([{ rule: "clash-hard", ids: ["pipe-shell-s1"] }]);
    expect(clashes.filter((c) => c.rule === "clash-hard" && c.ids.includes("real-1") && c.ids.some((id) => id.startsWith("pipe-real")))).toHaveLength(1);
  });

  it("refuses in plain words when it has nothing to read or would draw twice", async () => {
    await expect(run(shellScript(), baseModel(), [])).rejects.toThrow(/no linked model geometry.*linked: \{ walls, openings, spaces \}/);
    const first = await run(shellScript(), baseModel());
    await expect(run(shellScript({ id: "again" }), first.model)).rejects.toThrow(/already has 6 stand-in walls from this linked model/);
    const twoLinks = [WING, { ...WING, modelId: "arch-ifc-b", label: "Other.ifc" }];
    await expect(run(shellScript(), baseModel(), twoLinks)).rejects.toThrow(/2 linked models have walls on Level 1.*linkedModelId/);
    const named = await run(shellScript({ linkedModelId: "arch-ifc-b" }), baseModel(), twoLinks);
    expect((named.report("shell") as ThermalShellResult).summary.linkedModelId).toBe("arch-ifc-b");
    const unread = defineScript({ kind: "layout", reads: { levels: true }, parameters: {}, run: (ctx) => void building.thermalShellFromLink(ctx, { level: "Level 1" }) });
    await expect(run(unread, baseModel())).rejects.toThrow(/Set reads: \{ levels: true, kinds: \["wall", "space"/);
    // A length in a refusal reads in the model's own units, here feet and inches.
    await expect(run(shellScript({ height: units.mm(600) }), baseModel())).rejects.toThrow(/a wall height of 1'-11 5\/8" is too low to bound rooms/);
  });

  it("is in the reference: declarations and search", () => {
    expect(kitDeclarations()).toContain("thermalShellFromLink(ctx: ScriptContext, spec: ThermalShellFromLinkSpec): ThermalShellResult");
    for (const query of ["thermal shell from linked IFC", "loads from linked architecture", "analytical stand-in wall clash", "energy model linked ifc walls"]) {
      expect(searchReference(query).map((r) => r.name)).toContain("building.thermalShellFromLink");
    }
  });
});
