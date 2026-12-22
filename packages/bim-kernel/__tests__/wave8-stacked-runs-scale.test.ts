/**
 * @jest-environment node
 *
 * Wave 8 (#1068): verifies O(N + G) spatial-grid part-clearance lookup in
 * `computePlanRunLayout`, multi-trade parity across pipe and conduit stacked
 * runs inside host walls, and linear scaling from 2,000 to 16,000 parts/groups.
 */
import { performance } from "node:perf_hooks";
import {
  DEFAULT_SETTINGS,
  asElementId,
  asRevision,
  type BimElement,
  type Level,
  type MepSystem,
  type ModelState,
  type PartInstance,
  type RunSegment,
  type RunSize,
  type Wall,
} from "../src";
import { buildStackedRunCalloutLines, computePlanRunLayout, type StackedRunLayoutInput } from "../src/drawing/stacked-runs";

const FT = 304.8;
const IN = 25.4;
const LEVEL_ID = asElementId("lvl-1");

function makeLevel(): Level {
  return {
    id: LEVEL_ID,
    version: 1,
    authoredRev: {},
    kind: "level",
    name: "Level 1",
    elevationMm: 0,
  };
}

function makeSystem(id: string, name: string, systemKind: MepSystem["systemKind"], domain: MepSystem["domain"]): MepSystem {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "mep_system",
    name,
    systemKind,
    domain,
  };
}

function makeWall(id: string, x0: number, y0: number, x1: number, y1: number, thickness = 6 * IN): Wall {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "wall",
    start: { x: x0, y: y0 },
    end: { x: x1, y: y1 },
    thickness,
    height: 10 * FT,
    wallType: "partition",
  };
}

function makePart(id: string, x: number, y: number): PartInstance {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "part",
    typeId: asElementId("pt-generic"),
    levelId: LEVEL_ID,
    position: { x, y },
    offsetMm: 0,
    rotationDeg: 0,
    mark: id,
    values: {},
  };
}

function makeRun(
  id: string,
  domain: RunSegment["domain"],
  systemId: string,
  size: RunSize,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  z: number,
): RunSegment {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "run_segment",
    domain,
    systemId: asElementId(systemId),
    levelId: LEVEL_ID,
    start: { x: x0, y: y0, z },
    end: { x: x1, y: y1, z },
    size,
    links: {},
    branches: [],
    flow: 0,
  };
}

function buildLayoutInput(elements: Record<string, BimElement>, candidates: BimElement[], scale = 48): StackedRunLayoutInput {
  const model: ModelState = {
    modelId: "wave8-stacked-scale",
    revision: asRevision(1),
    elements,
    connections: [],
    settings: { ...DEFAULT_SETTINGS, unitSystem: "imperial" },
  };
  return {
    model,
    scale,
    detail: "medium",
    ceiling: false,
    offsetStackedRuns: true,
    floor: 0,
    reached: new Map(),
    candidates,
    isIncluded: () => true,
    lookOf: () => ({ visible: true, detailLevel: "medium" }),
  };
}

function buildWallClusterWorkload(groupCount: number): {
  readonly input: StackedRunLayoutInput;
  readonly expectedSideBySegId: ReadonlyMap<string, 1 | -1>;
} {
  const elements: Record<string, BimElement> = { [LEVEL_ID]: makeLevel() };
  const sysA = makeSystem("sys-a", "CW-1", "domestic_cold_water", "pipe");
  const sysB = makeSystem("sys-b", "HW-1", "domestic_hot_water", "pipe");
  elements[sysA.id] = sysA;
  elements[sysB.id] = sysB;

  const candidates: BimElement[] = [];
  const expectedSideBySegId = new Map<string, 1 | -1>();

  const cols = Math.ceil(Math.sqrt(groupCount));
  const pitchX = 12 * FT;
  const pitchY = 12 * FT;
  const segLen = 6 * FT;
  const pipeA: RunSize = { shape: "pipe", nominalMm: 2 * IN, material: "copper" };
  const pipeB: RunSize = { shape: "pipe", nominalMm: 0.75 * IN, material: "copper" };

  for (let g = 0; g < groupCount; g++) {
    const cx = (g % cols) * pitchX;
    const cy = Math.floor(g / cols) * pitchY;
    const wall = makeWall(`w-${g}`, cx, cy, cx + segLen, cy);
    const rA = makeRun(`ra-${g}`, "pipe", sysA.id, pipeA, cx + 100, cy, cx + segLen - 100, cy, 600);
    const rB = makeRun(`rb-${g}`, "pipe", sysB.id, pipeB, cx + 100, cy, cx + segLen - 100, cy, 900);
    // Alternate blocking side (+Y vs -Y): if part is on +Y, runs must fan to -Y (-1); if part is on -Y, fan to +Y (+1).
    const blockPlus = g % 2 === 0;
    const partY = cy + (blockPlus ? 200 : -200);
    const part = makePart(`p-${g}`, cx + segLen / 2, partY);
    expectedSideBySegId.set(rA.id, blockPlus ? -1 : 1);
    expectedSideBySegId.set(rB.id, blockPlus ? -1 : 1);

    elements[wall.id] = wall;
    elements[rA.id] = rA;
    elements[rB.id] = rB;
    elements[part.id] = part;
    candidates.push(wall, rA, rB, part);
  }

  return { input: buildLayoutInput(elements, candidates), expectedSideBySegId };
}

describe("stacked-runs spatial part grid and multi-trade parity (#1068)", () => {
  it("produces identical wall-clearance fan-out parity for pipe and conduit stacked runs", () => {
    const runScenario = (domain: "pipe" | "conduit", sizeA: RunSize, sizeB: RunSize, sysKindA: MepSystem["systemKind"], sysKindB: MepSystem["systemKind"], blockSign: 1 | -1) => {
      const elements: Record<string, BimElement> = { [LEVEL_ID]: makeLevel() };
      const sysA = makeSystem("sys-1", "S1", sysKindA, domain);
      const sysB = makeSystem("sys-2", "S2", sysKindB, domain);
      const wall = makeWall("w-1", 0, 10 * FT, 16 * FT, 10 * FT);
      const rA = makeRun("r-1", domain, sysA.id, sizeA, 2 * FT, 10 * FT, 14 * FT, 10 * FT, 600);
      const rB = makeRun("r-2", domain, sysB.id, sizeB, 2 * FT, 10 * FT, 14 * FT, 10 * FT, 900);
      const blocker = makePart("part-blocker", 8 * FT, 10 * FT + blockSign * 220);
      for (const el of [sysA, sysB, wall, rA, rB, blocker]) elements[el.id] = el;
      const input = buildLayoutInput(elements, [wall, rA, rB, blocker]);
      const layout = computePlanRunLayout(input);
      return { layout, model: input.model };
    };

    const pipePlusBlocked = runScenario(
      "pipe",
      { shape: "pipe", nominalMm: 2 * IN, material: "copper" },
      { shape: "pipe", nominalMm: 1 * IN, material: "copper" },
      "domestic_cold_water",
      "domestic_hot_water",
      1,
    );
    const conduitPlusBlocked = runScenario(
      "conduit",
      { shape: "conduit", tradeSizeMm: 1 * IN, conduitType: "emt" },
      { shape: "conduit", tradeSizeMm: 0.75 * IN, conduitType: "emt" },
      "power",
      "lighting",
      1,
    );
    const conduitMinusBlocked = runScenario(
      "conduit",
      { shape: "conduit", tradeSizeMm: 1 * IN, conduitType: "emt" },
      { shape: "conduit", tradeSizeMm: 0.75 * IN, conduitType: "emt" },
      "power",
      "lighting",
      -1,
    );

    expect(pipePlusBlocked.layout.groups).toHaveLength(1);
    expect(conduitPlusBlocked.layout.groups).toHaveLength(1);
    expect(pipePlusBlocked.layout.groups[0]?.wallCleared).toBe(true);
    expect(conduitPlusBlocked.layout.groups[0]?.wallCleared).toBe(true);
    // Both trades fan away from the +Y blocking part onto the -Y side with identical offset vectors.
    expect(pipePlusBlocked.layout.groups[0]?.calloutNormal.x).toBeCloseTo(0, 6);
    expect(pipePlusBlocked.layout.groups[0]?.calloutNormal.y).toBeCloseTo(-1, 6);
    expect(conduitPlusBlocked.layout.groups[0]?.calloutNormal.x).toBeCloseTo(0, 6);
    expect(conduitPlusBlocked.layout.groups[0]?.calloutNormal.y).toBeCloseTo(-1, 6);
    expect(conduitPlusBlocked.layout.offsets.get("r-1")).toEqual(pipePlusBlocked.layout.offsets.get("r-1"));
    expect(conduitPlusBlocked.layout.offsets.get("r-2")).toEqual(pipePlusBlocked.layout.offsets.get("r-2"));
    // Flipping the blocking part to -Y flips the conduit fan-out cleanly to +Y.
    expect(conduitMinusBlocked.layout.groups[0]?.calloutNormal.x).toBeCloseTo(0, 6);
    expect(conduitMinusBlocked.layout.groups[0]?.calloutNormal.y).toBeCloseTo(1, 6);
    expect(conduitMinusBlocked.layout.offsets.get("r-2")?.y).toBeGreaterThan(0);

    // Callouts render cleanly for both trades.
    const pipeLines = buildStackedRunCalloutLines(pipePlusBlocked.model, pipePlusBlocked.layout.groups[0]!);
    const conduitLines = buildStackedRunCalloutLines(conduitPlusBlocked.model, conduitPlusBlocked.layout.groups[0]!);
    expect(pipeLines).toHaveLength(2);
    expect(conduitLines).toHaveLength(2);
  });

  it("matches exact per-group wall-clearance output and scales linearly from 2,000 to 16,000 groups/parts", () => {
    const GROWTH = 8;
    const small = buildWallClusterWorkload(2000);
    const large = buildWallClusterWorkload(2000 * GROWTH);

    // Verify exact deterministic side-selection on every single group at both scales.
    // These layouts also warm up the code before it is timed.
    for (const { input, expectedSideBySegId } of [small, large]) {
      const layout = computePlanRunLayout(input);
      expect(layout.groups).toHaveLength(expectedSideBySegId.size / 2);
      for (const [segId, expectedSign] of expectedSideBySegId) {
        const off = layout.offsets.get(segId);
        expect(off).toBeDefined();
        expect(Math.sign(off!.y)).toBe(expectedSign);
      }
    }

    // Each sample lays out 16,000 groups in all: the large model once, or the small one
    // eight times, so garbage collection skews the comparison far less. One layout of
    // each let a small one finish between two collections when a large one couldn't, and
    // linear work failed now and then. Taking the fastest of five interleaved rounds keeps
    // pauses on a shared runner from deciding the result. A scan of every part per group
    // adds work in every round.
    const timeLayouts = (input: StackedRunLayoutInput, count: number): number[] => {
      const kept: unknown[] = []; // Small layouts stay in memory for the whole sample, as a large one does.
      return Array.from({ length: count }, () => {
        const t0 = performance.now();
        kept.push(computePlanRunLayout(input));
        return performance.now() - t0;
      });
    };
    const smallSamples: number[][] = [];
    const largeSamples: number[][] = [];
    for (let round = 0; round < 5; round++) {
      smallSamples.push(timeLayouts(small.input, GROWTH));
      largeSamples.push(timeLayouts(large.input, 1));
    }
    const fastest = (samples: readonly number[][]) => Math.min(...samples.map((sample) => sample.reduce((sum, ms) => sum + ms, 0)));
    const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

    // The same number of groups, so O(N+G) takes about as long either way. O(G*P) takes about 8x
    // as long once it outweighs the rest.
    expect(fastest(largeSamples) / fastest(smallSamples)).toBeLessThan(2.5);
    expect(median(smallSamples.flat())).toBeLessThan(1000);
  });
});
