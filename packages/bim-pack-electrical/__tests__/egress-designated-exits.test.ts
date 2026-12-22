/**
 * @jest-environment node
 *
 * Idea 68: egress lighting samples exit discharge only at the doors designated as exits, and reports every designated
 * exit it could not sample. Synthetic one-room floor; no project data.
 */
import { builtinCalcRegistry } from "@permitzip/bim-calc";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { asElementId, DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision, type Space } from "@permitzip/bim-kernel";
import { evaluateEgressPhotometrics } from "@permitzip/bim-pack-electrical";

const FT = 304.8;
installFirstPartyAddOns();

function runCmds(initial: ModelState, commands: readonly Command[]): ModelState {
  return withUpgradePolicy(
    () => true,
    () => {
      let m = initial;
      for (const cmd of commands) {
        const res = executeCommand(m, cmd);
        if (!res.ok) throw new Error(`${cmd.type} failed: ${res.error.code} — ${res.error.message}`);
        m = res.model;
      }
      return m;
    },
  );
}

/** A corridor with two exterior doors (D1, D2) in its south wall and one interior door (D3) in a partition. */
function floor(projection = 0, elevationMm = 0): ModelState {
  const base: ModelState = { modelId: "designated-exits", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  return runCmds(base, [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm },
    {
      type: "add_architecture",
      levelId: "L1",
      walls: [
        { wallId: "w-s", start: { x: 0, y: -projection }, end: { x: 40 * FT, y: -projection }, thicknessMm: 150, heightMm: 3000 },
        { wallId: "w-e", start: { x: 40 * FT, y: 0 }, end: { x: 40 * FT, y: 8 * FT }, thicknessMm: 150, heightMm: 3000 },
        { wallId: "w-n", start: { x: 40 * FT, y: 8 * FT }, end: { x: 0, y: 8 * FT }, thicknessMm: 150, heightMm: 3000 },
        { wallId: "w-w", start: { x: 0, y: 8 * FT }, end: { x: 0, y: 0 }, thicknessMm: 150, heightMm: 3000 },
        { wallId: "w-mid", start: { x: 20 * FT, y: 0 }, end: { x: 20 * FT, y: 8 * FT }, thicknessMm: 150, heightMm: 3000 },
      ],
      rooms: [
        { roomId: "corr-a", number: "100", name: "Corridor A", outline: [{ x: 0, y: 0 }, { x: 20 * FT, y: 0 }, { x: 20 * FT, y: 8 * FT }, { x: 0, y: 8 * FT }] },
        { roomId: "corr-b", number: "101", name: "Corridor B", outline: [{ x: 20 * FT, y: 0 }, { x: 40 * FT, y: 0 }, { x: 40 * FT, y: 8 * FT }, { x: 20 * FT, y: 8 * FT }] },
      ],
      openings: [
        { openingId: "d1", wallId: "w-s", kind: "door", offsetMm: 8 * FT, widthMm: 914, heightMm: 2134, mark: "D1" },
        { openingId: "d2", wallId: "w-s", kind: "door", offsetMm: 30 * FT, widthMm: 914, heightMm: 2134, mark: "D2" },
        { openingId: "d3", wallId: "w-mid", kind: "door", offsetMm: 4 * FT, widthMm: 914, heightMm: 2134, mark: "D3" },
      ],
      casework: [],
    },
  ]);
}

const discharge = (r: ReturnType<typeof evaluateEgressPhotometrics>) => r.paths.filter((p) => p.kind === "exit_discharge").map((p) => p.pathId).sort();

describe("egress lighting: designated exits (idea 68)", () => {
  const m = floor();

  it("without designated exits, every exterior door gets a discharge pad (as before)", () => {
    const r = evaluateEgressPhotometrics(m, { gridSpacingFt: 2 });
    expect(discharge(r)).toEqual(["egress_discharge:d1", "egress_discharge:d2"]);
    expect(r.coverage.exitDoors).toEqual({ source: "exterior_doors", designated: [], sampled: ["d1", "d2"] });
  });

  it("samples only the designated exit, not the ordinary exterior door", () => {
    const r = evaluateEgressPhotometrics(m, { gridSpacingFt: 2, exitDoorIds: ["d1"] });
    expect(discharge(r)).toEqual(["egress_discharge:d1"]);
    expect(r.coverage.exitDoors).toEqual({ source: "designated", designated: ["d1"], sampled: ["d1"] });
    expect(r.coverage.uncheckedRoutes).toEqual([]);
  });

  it("places a 6 ft square outside the wall on the floor even if the wall direction reverses", () => {
    const wall = m.elements["w-s"];
    if (wall?.kind !== "wall") throw new Error("Missing south wall");
    const reversed = { ...m, elements: { ...m.elements, [wall.id]: { ...wall, start: wall.end, end: wall.start } } };
    for (const model of [m, reversed]) {
      const r = evaluateEgressPhotometrics(model, { gridSpacingFt: 2, exitDoorIds: ["d1", "d1"] });
      expect(r.coverage.exitDoors.sampled).toEqual(["d1"]);
      const path = r.paths.find((p) => p.pathId === "egress_discharge:d1");
      expect(path?.areaSqFt).toBe(36);
      expect(path?.gridPoints).toHaveLength(9);
      for (const point of path!.gridPoints) {
        expect(point.yMm).toBeLessThan(-150 / 2);
        expect(point.zMm).toBe(0);
      }
    }
  });

  // The south entrance projects 750 mm beyond both the room and the building slab.
  function projected(distance = 750, external = ["d1", "w-s"], elevationMm = 0) {
    return runCmds(floor(distance, elevationMm), [
      { type: "create_element", kind: "slab", elementId: "floor", levelId: "L1", size: { thicknessMm: 150 },
        placement: { kind: "area", outline: [{ x: 0, y: 0 }, { x: 40 * FT, y: 0 }, { x: 40 * FT, y: 8 * FT }, { x: 0, y: 8 * FT }] } },
      { type: "set_element_values", elementIds: external, values: { "architecture.is_external": true } },
    ]);
  }

  it("samples the outdoor side of a designated projecting entrance without claiming emergency lighting evidence", () => {
    const model = projected();
    const wall = model.elements["w-s"];
    if (wall?.kind !== "wall") throw new Error("Missing south wall");
    expect(discharge(evaluateEgressPhotometrics(model))).toEqual([]);
    for (const host of [wall, { ...wall, start: wall.end, end: wall.start }]) {
      const r = evaluateEgressPhotometrics({ ...model, elements: { ...model.elements, [host.id]: host } }, { gridSpacingFt: 2, exitDoorIds: ["d1"] });
      expect(r.coverage.exitDoors.sampled).toEqual(["d1"]);
      const pad = r.paths.find((p) => p.pathId === "egress_discharge:d1");
      expect(pad?.areaSqFt).toBe(36);
      expect(pad?.gridPoints).toHaveLength(9);
      for (const point of pad!.gridPoints) expect(point.yMm).toBeLessThan(-750 - 150 / 2);
      expect(pad?.evidence.status).toBe("not_checked");
      expect(r.coverage.status).toBe("not_checked");
    }
  });

  // A slab below the door overlaps only a corner of the pad or crosses the outside probe.
  function underDoor(model: ModelState, projection: number, offset: number, x = 2800) {
    const outline = [{ x, y: -projection - 950 }, { x: 4200, y: -projection - 950 }, { x: 4200, y: 500 }, { x, y: 500 }];
    return runCmds(model, [{
      type: "create_element", kind: "slab", elementId: "pad-base", levelId: "L1",
      size: { thicknessMm: 400 }, baseOffsetMm: offset, placement: { kind: "area", outline },
    }]);
  }

  it.each([0, 750])("keeps the exterior pad above a buried slab at a %i mm projection", (projection) => {
    for (const x of [2800, 2000]) {
      const model = underDoor(projected(projection), projection, -500, x);
      const r = evaluateEgressPhotometrics(model, { gridSpacingFt: 2, exitDoorIds: ["d1"] });
      expect(r.coverage.exitDoors.sampled).toEqual(["d1"]);
      const pad = r.paths.find((p) => p.kind === "exit_discharge");
      expect(pad?.gridPoints).toHaveLength(9);
      if (!pad) throw new Error("Missing pad");
      for (const point of pad.gridPoints) {
        expect(point.yMm).toBeLessThan(-projection - 75);
        expect(point.zMm).toBe(0);
      }
      expect(pad?.evidence.status).toBe("not_checked");
    }
  });

  it("compares slab offsets locally and samples only the lowest level at its actual elevation", () => {
    const model = underDoor(projected(750, undefined, 4200), 750, -500);
    const options = { gridSpacingFt: 2, exitDoorIds: ["d1"] };
    const r = evaluateEgressPhotometrics(model, options);
    const points = r.paths.find((p) => p.kind === "exit_discharge")?.gridPoints;
    expect(points).toHaveLength(9);
    for (const point of points ?? []) expect(point.zMm).toBe(4200);
    const basement = runCmds(model, [{ type: "create_level", levelId: "B1", name: "Basement", elevationMm: 1200 }]);
    expect(evaluateEgressPhotometrics(basement, options).coverage.exitDoors.sampled).toEqual([]);
  });

  // At this projecting door the two points behind the threshold are at y = 150 and 450 mm.
  it.each([
    { shape: "remote shaft", x: 9000, y: 100, sampled: ["d1"] },
    { shape: "shaft at the first probe", x: 2300, y: 100, sampled: [] },
    { shape: "shaft between probes", x: 2300, y: 250, sampled: [] },
    { shape: "shaft touching the first probe", x: 2300, y: 50, sampled: [] },
    { shape: "shaft at the second probe", x: 2300, y: 400, sampled: [] },
    { shape: "notch between probes", x: 0, y: 250, sampled: [] },
  ])("checks the continuous floor behind a buried-slab exit with a $shape", ({ x, y, sampled }) => {
    const model = underDoor(projected(), 750, -500);
    const slab = model.elements.floor;
    if (slab?.kind !== "slab") throw new Error("Missing floor");
    const outline = x ? [...slab.outline] : [
      ...slab.outline, { x: 0, y: 350 }, { x: 2800, y: 350 }, { x: 2800, y }, { x: 0, y },
    ];
    const holes = x ? [[{ x, y }, { x: x + 400, y }, { x: x + 400, y: y + 100 }, { x, y: y + 100 }]] : [];
    const cut = runCmds(model, [{
      type: "set_element_placement", elementId: "floor",
      placement: { kind: "area", levelId: "L1", outline, holes, offsetMm: 0, vertical: "top" },
    }]);
    const r = evaluateEgressPhotometrics(cut, { gridSpacingFt: 2, exitDoorIds: ["d1"] });
    expect(r.coverage.exitDoors.sampled).toEqual(sampled);
    expect(r.coverage.status).toBe("not_checked");
  });

  it("uses the highest face, including slopes and bottom-justified slabs", () => {
    const model = underDoor(projected(), 750, -500);
    const base = model.elements["pad-base"];
    if (base?.kind !== "slab" || base.placement?.kind !== "area") throw new Error("Missing slab");
    for (const placement of [
      { ...base.placement, outline: base.placement.outline.slice(1) }, // stale area mirror
      { ...base.placement, vertical: "bottom" as const }, // -500 + 400 = -100 mm, above the floor underside
      { ...base.placement, slope: { directionDeg: 0, rise: 0.3 } }, // -500 + 1400 x 0.3 = -80 mm
      { ...base.placement, slope: { directionDeg: NaN, rise: 0.3 } },
    ]) {
      const m = { ...model, elements: { ...model.elements, [base.id]: { ...base, placement } } };
      expect(evaluateEgressPhotometrics(m, { exitDoorIds: ["d1"] }).coverage.exitDoors.sampled).toEqual([]);
    }
  });

  it("keeps ambiguous, touching, shallow and at-grade overlaps unchecked", () => {
    const noFloor = runCmds(floor(), [{ type: "set_element_values", elementIds: ["d1", "w-s"], values: { "architecture.is_external": true } }]);
    for (const model of [
      underDoor(noFloor, 0, -500),
      underDoor(projected(0, ["w-s"]), 0, -500),
      ...[-150, -50, 0].map((offset) => underDoor(projected(0), 0, offset)),
    ]) {
      const r = evaluateEgressPhotometrics(model, { exitDoorIds: ["d1"] });
      expect(r.coverage.uncheckedRoutes).toEqual([{ pathId: "egress_discharge:d1", reason: "exit_door_not_exterior" }]);
    }
  });

  it("keeps isolated, ambiguous, interior and incompletely marked entrances unchecked", () => {
    const conflict = runCmds(projected(), [{
      type: "create_element", kind: "slab", elementId: "opposite", levelId: "L1", size: { thicknessMm: 150 },
      placement: { kind: "area", outline: [{ x: 0, y: -2500 }, { x: 5000, y: -2500 }, { x: 5000, y: -1500 }, { x: 0, y: -1500 }] },
    }]);
    const interior = runCmds(m, [{ type: "set_element_values", elementIds: ["d3", "w-mid"], values: { "architecture.is_external": true } }]);
    for (const model of [projected(1800), conflict, projected(750, ["d1"]), projected(750, ["w-s"]), interior]) {
      const door = model === interior ? "d3" : "d1";
      const r = evaluateEgressPhotometrics(model, { exitDoorIds: [door] });
      expect(r.coverage.exitDoors.sampled).toEqual([]);
      expect(r.coverage.uncheckedRoutes).toEqual([{ pathId: `egress_discharge:${door}`, reason: "exit_door_not_exterior" }]);
    }
  });

  it("does not turn the pad back into the corridor when a detached slab touches the outside probe", () => {
    const model = runCmds(projected(), [{
      type: "create_element", kind: "slab", elementId: "opposite", levelId: "L1", size: { thicknessMm: 150 },
      placement: { kind: "area", outline: [{ x: 0, y: -1500 }, { x: 5000, y: -1500 }, { x: 5000, y: -1200 }, { x: 0, y: -1200 }] },
    }]);
    const r = evaluateEgressPhotometrics(model, { exitDoorIds: ["d1"] });
    expect(r.coverage.exitDoors.sampled).toEqual([]);
    expect(r.coverage.uncheckedRoutes).toEqual([{ pathId: "egress_discharge:d1", reason: "exit_door_not_exterior" }]);
  });

  it("uses every room in a grouped space for orientation and rejects partial overlap with a later room", () => {
    const model = projected();
    const second = model.elements["corr-b"];
    if (second?.kind !== "room") throw new Error("Missing second room");
    const base: Space = {
      id: asElementId("suite"), kind: "space", version: 1, authoredRev: {}, name: "Suite", number: "1", levelId: asElementId("L1"),
      origin: { kind: "drawn" }, bounds: { kind: "rooms", roomIds: [asElementId("corr-b"), asElementId("corr-a")] },
    };
    const sample = (m: ModelState) => evaluateEgressPhotometrics(m, { exitDoorIds: ["d1"] }).coverage.exitDoors.sampled;
    expect(sample({ ...model, elements: { ...model.elements, suite: base } })).toEqual(["d1"]);
    const conflict = { ...second, outline: [{ x: 3100, y: -1700 }, { x: 6000, y: -1700 }, { x: 6000, y: -1300 }, { x: 3100, y: -1300 }] };
    const suite = { ...base, bounds: { kind: "rooms" as const, roomIds: [asElementId("corr-a"), second.id] } };
    expect(sample({ ...model, elements: { ...model.elements, suite, "corr-b": conflict } })).toEqual([]);
  });

  it("reports a requested discharge suppressed by explicit-only sampling", () => {
    const r = evaluateEgressPhotometrics(m, { explicitOnly: true, exitDoorIds: ["d1", "missing"] });
    expect(r.coverage.exitDoors.sampled).toEqual([]);
    expect(r.coverage.uncheckedRoutes).toEqual([
      { pathId: "egress_discharge:d1", reason: "exit_discharge_disabled" },
      { pathId: "egress_discharge:missing", reason: "exit_door_not_found" },
    ]);
  });

  it("resolves a designated door's actual host level before applying the filter", () => {
    const model = runCmds(m, [{ type: "create_level", levelId: "L2", name: "Upper", elevationMm: 4000 }]);
    const wall = model.elements["w-s"];
    if (wall?.kind !== "wall") throw new Error("Missing south wall");
    const partition = wall.partition;
    if (!partition) throw new Error("Missing south wall partition");
    const onLevel = (level: string): ModelState => ({
      ...model, elements: { ...model.elements, [wall.id]: { ...wall, partition: { ...partition, level } } },
    });
    const upper = onLevel("Upper");
    const filtered = evaluateEgressPhotometrics(upper, { level: "L1", exitDoorIds: ["d1"] });
    expect(filtered.coverage.ignoredByLevelFilter).toEqual(["egress_discharge:d1"]);
    expect(filtered.coverage.uncheckedRoutes).toEqual([]);
    const inScope = evaluateEgressPhotometrics(upper, { level: "Upper", exitDoorIds: ["d1"] });
    expect(inScope.coverage.uncheckedRoutes).toEqual([{ pathId: "egress_discharge:d1", reason: "exit_door_not_exterior" }]);
    const missing = evaluateEgressPhotometrics(onLevel("Missing"), { exitDoorIds: ["d1"] });
    expect(missing.coverage.exitDoors.sampled).toEqual([]);
    expect(missing.coverage.uncheckedRoutes).toEqual([{ pathId: "egress_discharge:d1", reason: "unresolved_level" }]);
  });

  it("reports a designated exit it could not sample instead of dropping it", () => {
    const r = evaluateEgressPhotometrics(m, { gridSpacingFt: 2, exitDoorIds: ["d1", "d3", "gone"] });
    expect(discharge(r)).toEqual(["egress_discharge:d1"]);
    expect(r.coverage.uncheckedRoutes).toEqual([
      { pathId: "egress_discharge:d3", reason: "exit_door_not_exterior" },
      { pathId: "egress_discharge:gone", reason: "exit_door_not_found" },
    ]);
    expect(r.coverage.status).toBe("not_checked");
  });

  it("the calc takes the list and warns when no door is designated", () => {
    const run = builtinCalcRegistry().run({ calc: "electrical.photometrics_egress", model: m, inputs: { exitDoorIds: [] } });
    if (!run.ok) throw new Error(run.reason);
    expect((run.run.detail as ReturnType<typeof evaluateEgressPhotometrics>).paths.some((p) => p.kind === "exit_discharge")).toBe(false);
    expect(run.run.issues.map((i) => i.message)).toContain("No door is designated as an exit, so no exit discharge was sampled.");
  });
});
