/**
 * @jest-environment node
 *
 * Idea 68: egress lighting samples exit discharge only at the doors designated as exits, and reports every designated
 * exit it could not sample. Synthetic one-room floor; no project data.
 */
import { builtinCalcRegistry } from "@permitzip/bim-calc";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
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
function floor(): ModelState {
  const base: ModelState = { modelId: "designated-exits", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  return runCmds(base, [
    { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 },
    {
      type: "add_architecture",
      levelId: "L1",
      walls: [
        { wallId: "w-s", start: { x: 0, y: 0 }, end: { x: 40 * FT, y: 0 }, thicknessMm: 150, heightMm: 3000 },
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
