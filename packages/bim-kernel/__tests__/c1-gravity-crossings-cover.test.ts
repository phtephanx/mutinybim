/**
 * @jest-environment node
 *
 * Issue #314: Gravity & pressure network kernel upgrades:
 * - Per-edge end inverts, multi-port structure drops, and incremental `touched` walk
 * - Spatial-indexed 3D run-to-run crossing clearance & profile projection
 * - Surface cover-depth & trench-depth evaluation along sloped / vertically-offset segments
 * - Cross-service boundary handoffs & quantity propagation
 */
import { runInNewContext } from "node:vm";
import { performance } from "node:perf_hooks";
import { asElementId, surfaceProfileAlong, type BimElement, type Level, type MepSystem, type PartInstance, type RunSegment, type ServiceLink } from "../src";
import {
  crossingProfileProjections,
  END_INVERT_KEY,
  evaluateCrossingClearances,
  evaluateRunCoverDepth,
  findRunCrossings,
  gravityNetworkOf,
  HANDOFF_FROM_SYSTEM_KEY,
  HANDOFF_QUANTITY_PREFIX,
  HANDOFF_SYSTEM_KEY,
  HANDOFF_TARGET_ID_KEY,
  HANDOFF_TO_SYSTEM_KEY,
  OUTER_DIAMETER_KEY,
  resolveServiceHandoffs,
  START_INVERT_KEY,
  transferQuantitiesAcrossHandoffs,
  VERTICAL_OFFSET_KEY,
  walkGravity,
  type GravityEdge,
  type GravityNetwork,
  type GravitySlopeRules,
} from "../src/connections";

const FT = 304.8;
const IN = 25.4;
const id = asElementId;
const base = { version: 1, authoredRev: {} };

function makeLevel(lid: string, elevationMm = 0): Level {
  return { ...base, id: id(lid), kind: "level", name: lid, elevationMm };
}

function makeSystem(sid: string, systemKind: string, name = sid): MepSystem {
  return { ...base, id: id(sid), kind: "mep_system", name, systemKind, domain: "pipe" };
}

function makePart(pid: string, x: number, y: number, values: Record<string, number | string | boolean> = {}, links?: PartInstance["links"]): PartInstance {
  return {
    ...base,
    id: id(pid),
    kind: "part",
    typeId: id("pt"),
    levelId: id("lvl"),
    position: { x, y },
    offsetMm: 0,
    rotationDeg: 0,
    mark: pid.toUpperCase(),
    values,
    ...(links ? { links } : {}),
  };
}

function makeSegment(
  sid: string,
  systemId: string,
  start: { x: number; y: number; z: number },
  end: { x: number; y: number; z: number },
  opts: {
    diameterMm?: number;
    links?: RunSegment["links"];
    values?: RunSegment["values"];
    flow?: number;
    levelId?: string;
  } = {},
): RunSegment {
  return {
    ...base,
    id: id(sid),
    kind: "run_segment",
    domain: "pipe",
    systemId: id(systemId),
    levelId: id(opts.levelId ?? "lvl"),
    start,
    end,
    size: { shape: "pipe", nominalMm: opts.diameterMm ?? 304.8, material: "pe" },
    links: opts.links ?? {},
    branches: [],
    flow: opts.flow ?? 0,
    ...(opts.values ? { values: opts.values } : {}),
  };
}

describe("per-edge inverts, multi-port structure drops, and incremental touched walk", () => {
  // Multi-port structure MH1 with 3 distinct incoming inverts (234.81', 237.13', 237.05')
  // and 1 outgoing invert (234.71') draining to OUT (234.21').
  const net: GravityNetwork = {
    nodes: [
      { id: "CB1", invertMm: 235.81 * FT, topMm: 242 * FT },
      { id: "CB2", topMm: 243 * FT }, // free: derives from e2's explicit downstreamInvertMm (237.13')
      { id: "CB3", invertMm: 237.3 * FT, topMm: 243 * FT }, // 0.25' fall over 100' -> 0.25% (< 0.5% minSlope -> too_flat)
      { id: "MH1", invertMm: 234.71 * FT, topMm: 241 * FT },
      { id: "OUT", invertMm: 234.21 * FT },
    ],
    edges: [
      { id: "e1", from: "CB1", to: "MH1", lengthMm: 100 * FT, downstreamInvertMm: 234.81 * FT, outerDiameterMm: 15 * IN },
      { id: "e2", from: "CB2", to: "MH1", lengthMm: 100 * FT, downstreamInvertMm: 237.13 * FT, outerDiameterMm: 12 * IN },
      { id: "e3", from: "CB3", to: "MH1", lengthMm: 100 * FT, downstreamInvertMm: 237.05 * FT, outerDiameterMm: 12 * IN },
      { id: "eOut", from: "MH1", to: "OUT", lengthMm: 100 * FT, upstreamInvertMm: 234.71 * FT, downstreamInvertMm: 234.21 * FT, outerDiameterMm: 18 * IN },
    ],
  };

  const rules: GravitySlopeRules = { minSlope: () => 0.005 };

  it("uses each edge's explicit per-port invert while preserving node derivation and slope checks", () => {
    const w = walkGravity(net, rules);
    expect(w.problems).toEqual([]);
    const byEdge = new Map(w.edges.map((e) => [e.edgeId, e]));
    const byNode = new Map(w.nodes.map((n) => [n.nodeId, n]));

    // e1: 235.81' -> 234.81' over 100' = 1.00% (ok)
    const e1 = byEdge.get("e1");
    expect(e1?.status).toBe("ok");
    expect((e1?.upstreamInvertMm ?? 0) / FT).toBeCloseTo(235.81, 6);
    expect((e1?.downstreamInvertMm ?? 0) / FT).toBeCloseTo(234.81, 6);
    expect((e1?.fallMm ?? 0) / FT).toBeCloseTo(1.0, 6);
    expect(e1?.slope).toBeCloseTo(0.01, 6);

    // e2: CB2 is free, so it derives from e2's explicit downstream invert 237.13' + 0.5% * 100' = 237.63'
    const e2 = byEdge.get("e2");
    expect(e2?.status).toBe("ok");
    expect((e2?.downstreamInvertMm ?? 0) / FT).toBeCloseTo(237.13, 6);
    expect((e2?.upstreamInvertMm ?? 0) / FT).toBeCloseTo(237.63, 6);
    expect((byNode.get("CB2")?.invertMm ?? 0) / FT).toBeCloseTo(237.63, 6);

    // e3: 237.30' -> 237.05' = 0.25' over 100' (needs 0.50' -> 0.25' shortfall)
    const e3 = byEdge.get("e3");
    expect(e3?.status).toBe("too_flat");
    expect((e3?.fallMm ?? 0) / FT).toBeCloseTo(0.25, 6);
    expect((e3?.shortfallMm ?? 0) / FT).toBeCloseTo(0.25, 6);

    // eOut: 234.71' -> 234.21' = 0.50' over 100' = 0.50% (ok)
    const eOut = byEdge.get("eOut");
    expect(eOut?.status).toBe("ok");
    expect((eOut?.upstreamInvertMm ?? 0) / FT).toBeCloseTo(234.71, 6);
    expect((eOut?.downstreamInvertMm ?? 0) / FT).toBeCloseTo(234.21, 6);
  });

  it("supports incremental touched walks without re-walking unrelated branches", () => {
    const wCb2 = walkGravity(net, rules, ["CB2"]);
    expect(wCb2.problems).toEqual([]);
    expect(wCb2.edges.map((e) => e.edgeId)).toEqual(["e2"]);
    expect(wCb2.visitedNodes).toBeLessThanOrEqual(2);
    expect((wCb2.edges[0]?.upstreamInvertMm ?? 0) / FT).toBeCloseTo(237.63, 6);

    // Touching MH1 re-checks all 3 incoming segments and its outgoing segment.
    const wMh1 = walkGravity(net, rules, ["MH1"]);
    expect(new Set(wMh1.edges.map((e) => e.edgeId))).toEqual(new Set(["e1", "e2", "e3", "eOut"]));
  });

  it("emits a clear problem when an incoming edge's downstreamInvertMm is below the node's outgoing invert", () => {
    const badNet: GravityNetwork = {
      ...net,
      edges: net.edges.map((e): GravityEdge => (e.id === "e1" ? { ...e, downstreamInvertMm: 234.5 * FT } : e)),
    };
    const w = walkGravity(badNet, rules);
    expect(w.problems.length).toBeGreaterThan(0);
    expect(w.problems[0]).toMatch(/Segment e1 enters MH1 at .*, below MH1's outgoing invert/);
  });

  it("passes (node, inEdge, outEdge) into dropAcrossMm for crown-matching while staying 1-arg compatible", () => {
    const simple: GravityNetwork = {
      nodes: [{ id: "A" }, { id: "MH", invertMm: 10_000 }, { id: "OUT", invertMm: 9_000 }],
      edges: [
        { id: "in12", from: "A", to: "MH", lengthMm: 20_000, outerDiameterMm: 300 },
        { id: "out18", from: "MH", to: "OUT", lengthMm: 20_000, outerDiameterMm: 450 },
      ],
    };
    // Match crown elevations across MH: drop = max(0, outOD - inOD) = 150 mm.
    const crownMatch: GravitySlopeRules = {
      minSlope: () => 0.01,
      dropAcrossMm: (_node, inEdge, outEdge) => Math.max(0, (outEdge?.outerDiameterMm ?? 0) - (inEdge?.outerDiameterMm ?? 0)),
    };
    const w = walkGravity(simple, crownMatch);
    // A invert = 10_000 + 150 (crown drop) + 0.01 * 20_000 (200) = 10_350 mm
    expect(w.nodes.find((n) => n.nodeId === "A")?.invertMm).toBeCloseTo(10_350, 6);
    expect(w.edges.find((e) => e.edgeId === "in12")?.status).toBe("ok");
  });

  it("reads neutral gravity.start_invert_mm / gravity.end_invert_mm keys aligned with flow orientation in gravityNetworkOf", () => {
    const sys = makeSystem("sys-g", "test.gravity");
    const mh1 = makePart("mh1", 0, 0, { inv: 235.81 * FT });
    const mh2 = makePart("mh2", 100 * FT, 0, { inv: 234.71 * FT });
    const out = makePart("out", 200 * FT, 0, { inv: 234.21 * FT });
    // Segment s1 is drawn UPHILL (start at mh2, end at mh1), so towardEnd === false.
    const s1 = makeSegment(
      "s1",
      "sys-g",
      { x: 100 * FT, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
      {
        diameterMm: 15 * IN,
        links: { start: { elementId: id("mh2"), port: "in1" }, end: { elementId: id("mh1"), port: "out" } },
        values: {
          [START_INVERT_KEY]: 234.81 * FT, // at mh2 (downstream end!)
          [END_INVERT_KEY]: 235.81 * FT, // at mh1 (upstream end!)
        },
      },
    );
    const s2 = makeSegment(
      "s2",
      "sys-g",
      { x: 100 * FT, y: 0, z: 0 },
      { x: 200 * FT, y: 0, z: 0 },
      {
        diameterMm: 18 * IN,
        links: { start: { elementId: id("mh2"), port: "out" }, end: { elementId: id("out"), port: "in" } },
        values: {
          [START_INVERT_KEY]: 234.71 * FT,
          [END_INVERT_KEY]: 234.21 * FT,
        },
      },
    );
    const elements: Record<string, BimElement> = Object.fromEntries([sys, mh1, mh2, out, s1, s2].map((e) => [e.id, e]));
    const g = gravityNetworkOf(elements, {
      systemKinds: ["test.gravity"],
      fixedInvertMm: (p) => (typeof p.values["inv"] === "number" ? p.values["inv"] : undefined),
      outfalls: ["out"],
    });
    const edgeS1 = g.network.edges.find((e) => e.id === "s1");
    expect(edgeS1).toMatchObject({ from: "mh1", to: "mh2", outerDiameterMm: 15 * IN });
    expect((edgeS1?.upstreamInvertMm ?? 0) / FT).toBeCloseTo(235.81, 6);
    expect((edgeS1?.downstreamInvertMm ?? 0) / FT).toBeCloseTo(234.81, 6);

    // Custom edgeInvertsMm callback overrides neutral keys.
    const gCustom = gravityNetworkOf(elements, {
      systemKinds: ["test.gravity"],
      outfalls: ["out"],
      edgeInvertsMm: (seg) => (seg.id === "s1" ? { upstreamMm: 236.0 * FT, downstreamMm: 235.0 * FT } : undefined),
    });
    const edgeCustom = gCustom.network.edges.find((e) => e.id === "s1");
    expect((edgeCustom?.upstreamInvertMm ?? 0) / FT).toBeCloseTo(236.0, 6);
    expect((edgeCustom?.downstreamInvertMm ?? 0) / FT).toBeCloseTo(235.0, 6);
  });
});

describe("spatial-indexed 3D run-to-run crossing clearance and profile projection", () => {
  it("computes clean crossings, vertical clearance violations, 3D clashes, and profile projections", () => {
    const lvl = makeLevel("lvl", 0);
    const sysA = makeSystem("sysA", "test.line_a");
    const sysB = makeSystem("sysB", "test.line_b");

    // Clean crossing at (5000, 0): A at z=3000 (OD 300), B at z=2000 (OD 200) -> vertical clearance = 1000 - 250 = 750 mm
    const aClean = makeSegment("a-clean", "sysA", { x: 0, y: 0, z: 3000 }, { x: 10_000, y: 0, z: 3000 }, { diameterMm: 300 });
    const bClean = makeSegment("b-clean", "sysB", { x: 5000, y: -5000, z: 2000 }, { x: 5000, y: 5000, z: 2000 }, { diameterMm: 200 });

    // Vertical clearance violation at (25000, 0): A at z=2500 (OD 300), B at z=2000 (OD 200) -> clearance = 500 - 250 = 250 mm (< 457.2 mm = 18")
    const aTight = makeSegment("a-tight", "sysA", { x: 20_000, y: 0, z: 2500 }, { x: 30_000, y: 0, z: 2500 }, { diameterMm: 300 });
    const bTight = makeSegment("b-tight", "sysB", { x: 25_000, y: -5000, z: 2000 }, { x: 25_000, y: 5000, z: 2000 }, { diameterMm: 200 });

    // Direct 3D clash at (45000, 0): A at z=2050 (OD 300), B at z=2000 (OD 200) -> clearance = 50 - 250 = -200 mm
    const aClash = makeSegment("a-clash", "sysA", { x: 40_000, y: 0, z: 2050 }, { x: 50_000, y: 0, z: 2050 }, { diameterMm: 300 });
    const bClash = makeSegment("b-clash", "sysB", { x: 45_000, y: -5000, z: 2000 }, { x: 45_000, y: 5000, z: 2000 }, { diameterMm: 200 });

    const elements: Record<string, BimElement> = Object.fromEntries(
      [lvl, sysA, sysB, aClean, bClean, aTight, bTight, aClash, bClash].map((e) => [e.id, e]),
    );

    const crossings = findRunCrossings(elements, { systemKindsA: ["test.line_a"], systemKindsB: ["test.line_b"] });
    expect(crossings).toHaveLength(3);

    const byA = new Map(crossings.map((c) => [c.segmentAId, c]));
    expect(byA.get("a-clean")).toMatchObject({
      kind: "crossing",
      segmentAId: "a-clean",
      segmentBId: "b-clean",
      pointMm: { x: 5000, y: 0 },
      stationAMm: 5000,
      stationBMm: 5000,
      centerlineZAMm: 3000,
      centerlineZBMm: 2000,
      outerDiameterAMm: 300,
      outerDiameterBMm: 200,
      verticalClearanceMm: 750,
      horizontalClearanceMm: 0,
      above: "a",
    });

    expect(byA.get("a-tight")).toMatchObject({ verticalClearanceMm: 250, above: "a" });
    expect(byA.get("a-clash")).toMatchObject({ verticalClearanceMm: -200, above: "clash" });

    const violations = evaluateCrossingClearances(crossings, { minVerticalMm: 18 * IN, units: "metric" });
    expect(violations).toHaveLength(2);
    const vTight = violations.find((v) => v.crossing.segmentAId === "a-tight");
    const vClash = violations.find((v) => v.crossing.segmentAId === "a-clash");

    expect(vTight).toMatchObject({
      kind: "vertical_clearance",
      actualClearanceMm: 250,
      requiredClearanceMm: 18 * IN,
      stationMm: 5000,
      elevationMm: 2000,
      diameterMm: 200,
    });
    expect(vTight?.shortfallMm).toBeCloseTo(18 * IN - 250, 6);
    expect(vTight?.message).toMatch(/vertical clearance/);

    expect(vClash).toMatchObject({
      kind: "clash",
      actualClearanceMm: -200,
      stationMm: 5000,
      elevationMm: 2000,
      diameterMm: 200,
    });
    expect(vClash?.message).toMatch(/clashes/);

    const proj = crossingProfileProjections(crossings, "a-tight");
    expect(proj).toHaveLength(1);
    expect(proj[0]).toMatchObject({ otherSegmentId: "b-tight", stationMm: 5000, elevationMm: 2000, diameterMm: 200 });
  });

  it("respects VERTICAL_OFFSET_KEY when checking vertically-offset segments", () => {
    const sysA = makeSystem("sysA", "test.line_a");
    const sysB = makeSystem("sysB", "test.line_b");
    const a = makeSegment("a", "sysA", { x: 0, y: 0, z: 2000 }, { x: 10_000, y: 0, z: 2000 }, { diameterMm: 200, values: { [VERTICAL_OFFSET_KEY]: -800 } });
    const b = makeSegment("b", "sysB", { x: 5000, y: -5000, z: 2000 }, { x: 5000, y: 5000, z: 2000 }, { diameterMm: 200 });
    const elements: Record<string, BimElement> = Object.fromEntries([sysA, sysB, a, b].map((e) => [e.id, e]));
    const crossings = findRunCrossings(elements, { systemKindsA: ["test.line_a"], systemKindsB: ["test.line_b"] });
    expect(crossings).toHaveLength(1);
    expect(crossings[0]).toMatchObject({ centerlineZAMm: 1200, centerlineZBMm: 2000, verticalClearanceMm: 600, above: "b" });
  });

  it("detects horizontal parallel separation violations without flagging well-separated parallels or connected segments", () => {
    const sysA = makeSystem("sysA", "test.line_a");
    const sysB = makeSystem("sysB", "test.line_b");
    const node = makePart("n1", 0, 0);

    // Parallel pair 1: 1500 mm center-to-center, ODs 300 + 200 -> 1250 mm wall-to-wall (< 3048 mm = 10' min horizontal separation)
    const a1 = makeSegment("a1", "sysA", { x: 0, y: 0, z: 2000 }, { x: 20_000, y: 0, z: 2000 }, { diameterMm: 300 });
    const b1 = makeSegment("b1", "sysB", { x: 0, y: 1500, z: 2000 }, { x: 20_000, y: 1500, z: 2000 }, { diameterMm: 200 });

    // Parallel pair 2: 4000 mm center-to-center -> 3750 mm wall-to-wall (>= 3048 mm -> clean)
    const bFar = makeSegment("b-far", "sysB", { x: 0, y: 4000, z: 2000 }, { x: 20_000, y: 4000, z: 2000 }, { diameterMm: 200 });

    // Connected pair sharing part n1 -> excluded by default
    const aConn = makeSegment("a-conn", "sysA", { x: -10_000, y: -50_000, z: 2000 }, { x: 0, y: -50_000, z: 2000 }, { links: { end: { elementId: id("n1"), port: "p1" } } });
    const bConn = makeSegment("b-conn", "sysB", { x: 0, y: -50_000, z: 2000 }, { x: 10_000, y: -50_000, z: 2000 }, { links: { start: { elementId: id("n1"), port: "p2" } } });

    const elements: Record<string, BimElement> = Object.fromEntries(
      [sysA, sysB, node, a1, b1, bFar, aConn, bConn].map((e) => [e.id, e]),
    );

    const crossings = findRunCrossings(elements, {
      systemKindsA: ["test.line_a"],
      systemKindsB: ["test.line_b"],
      minHorizontalClearanceMm: 10 * FT,
    });
    expect(crossings).toHaveLength(1);
    expect(crossings[0]).toMatchObject({
      kind: "parallel",
      segmentAId: "a1",
      segmentBId: "b1",
      stationAMm: 10_000,
      stationBMm: 10_000,
      horizontalClearanceMm: 1250,
    });

    const violations = evaluateCrossingClearances(crossings, { minVerticalMm: 18 * IN, minHorizontalMm: 10 * FT, units: "metric" });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({
      kind: "horizontal_clearance",
      actualClearanceMm: 1250,
      requiredClearanceMm: 10 * FT,
    });
    expect(violations[0]?.shortfallMm).toBeCloseTo(10 * FT - 1250, 6);
    expect(violations[0]?.message).toMatch(/horizontally/);
  });

  it("scales cleanly with a 1,000-segment uniform spatial grid", () => {
    const sysA = makeSystem("sysA", "test.line_a");
    const sysB = makeSystem("sysB", "test.line_b");
    const els: BimElement[] = [sysA, sysB];

    // 500 disjoint 10 m east-west segments of sysA + 500 disjoint 10 m north-south segments of sysB,
    // arranged so exactly 500 pairs cross (one B crosses each A at its midpoint).
    for (let i = 0; i < 500; i++) {
      const col = i % 25;
      const row = Math.floor(i / 25);
      const ox = col * 20_000;
      const oy = row * 20_000;
      els.push(
        makeSegment(`a-${i}`, "sysA", { x: ox, y: oy + 5000, z: 3000 }, { x: ox + 10_000, y: oy + 5000, z: 3000 }, { diameterMm: 300 }),
        makeSegment(`b-${i}`, "sysB", { x: ox + 5000, y: oy, z: 2000 }, { x: ox + 5000, y: oy + 10_000, z: 2000 }, { diameterMm: 200 }),
      );
    }
    const elements: Record<string, BimElement> = Object.fromEntries(els.map((e) => [e.id, e]));

    const t0 = performance.now();
    const crossings = findRunCrossings(elements, { systemKindsA: ["test.line_a"], systemKindsB: ["test.line_b"] });
    const elapsedMs = performance.now() - t0;

    expect(crossings).toHaveLength(500);
    expect(crossings.every((c) => c.verticalClearanceMm === 750 && c.above === "a")).toBe(true);
    expect(elapsedMs).toBeLessThan(250);
  });
});

describe("surface cover-depth and trench-depth evaluator", () => {
  it("evaluates cover and trench depth along a sloped segment under a sloped surface", () => {
    // 20 m segment sloping down from z=8500 to z=8000 (centerline), OD 400 mm -> crown 8700 -> 8200, invert 8300 -> 7800.
    // Surface slopes down MORE steeply from 10_000 at x=0 to 9_000 at x=20_000 (so minimum cover occurs at x=20_000!).
    const seg = makeSegment("s-cov", "sys", { x: 0, y: 0, z: 8500 }, { x: 20_000, y: 0, z: 8000 }, { diameterMm: 400 });
    const surface = (xMm: number): number => 10_000 - 0.05 * xMm;

    const res = evaluateRunCoverDepth(seg, surface, { sampleStepMm: 2_000, minCoverMm: 900 });
    expect(res.lengthMm).toBeCloseTo(20_000, 6);
    expect(res.outerDiameterMm).toBe(400);
    expect(res.samples).toHaveLength(11); // 0, 2000, ..., 20000
    // At x=0: surface=10000, crown=8700 -> cover=1300, trench=1700
    // At x=20000: surface=9000, crown=8200 -> cover=800, trench=1200
    expect(res.maxCoverMm).toBeCloseTo(1300, 6);
    expect(res.minCoverMm).toBeCloseTo(800, 6);
    expect(res.minCoverStationMm).toBeCloseTo(20_000, 6);
    expect(res.minCoverPointMm).toEqual({ x: 20_000, y: 0 });
    expect(res.minTrenchDepthMm).toBeCloseTo(1200, 6);
    expect(res.maxTrenchDepthMm).toBeCloseTo(1700, 6);
    expect(res.meetsMinCover).toBe(false);

    // Vertically offsetting the same segment down by 500 mm brings min cover to 1300 mm (>= 900 mm -> meetsMinCover: true).
    const lowered: RunSegment = { ...seg, values: { [VERTICAL_OFFSET_KEY]: -500, [OUTER_DIAMETER_KEY]: 400 } };
    const resLowered = evaluateRunCoverDepth(lowered, surface, { sampleStepMm: 2_000, minCoverMm: 900 });
    expect(resLowered.minCoverMm).toBeCloseTo(1300, 6);
    expect(resLowered.minTrenchDepthMm).toBeCloseTo(1700, 6);
    expect(resLowered.meetsMinCover).toBe(true);
  });

  it("supports custom invertAt(t) and handles null surface samples cleanly", () => {
    const seg = makeSegment("s-inv", "sys", { x: 0, y: 0, z: 0 }, { x: 10_000, y: 0, z: 0 }, { diameterMm: 300 });
    const res = evaluateRunCoverDepth(seg, (x) => (x >= 5000 ? 5000 : null), {
      sampleStepMm: 2_500,
      minCoverMm: 1_000,
      invertAt: (t) => 3500 - 200 * t,
    });
    // Valid samples at t=0.5 (inv=3400, crown=3700, cover=1300), t=0.75 (inv=3350, crown=3650, cover=1350), t=1.0 (inv=3300, crown=3600, cover=1400)
    expect(res.minCoverMm).toBeCloseTo(1300, 6);
    expect(res.maxCoverMm).toBeCloseTo(1400, 6);
    expect(res.minCoverStationMm).toBeCloseTo(5_000, 6);
    // Half the run has no ground above it: what was read is deep enough, the rest is not known.
    expect(res.meetsMinCover).toBeNull();
    expect(res.uncoveredLengthMm).toBeCloseTo(5_000, 6);
    // A shortfall where there is ground is still a shortfall.
    expect(evaluateRunCoverDepth(seg, (x) => (x >= 5000 ? 5000 : null), { sampleStepMm: 2_500, minCoverMm: 1_350, invertAt: (t) => 3500 - 200 * t }).meetsMinCover).toBe(false);

    // Completely outside surface coverage returns null aggregates.
    const outside = evaluateRunCoverDepth(seg, () => null, { minCoverMm: 1_000 });
    expect(outside.minCoverMm).toBeNull();
    expect(outside.maxCoverMm).toBeNull();
    expect(outside.minTrenchDepthMm).toBeNull();
    expect(outside.meetsMinCover).toBeNull();
  });
});

describe("cover read along a surface's own faces", () => {
  // Level pipe, 200 mm across, crown at 9,100. Ground at 10,000: 900 mm of cover on the flat.
  const pipe = (lengthMm: number): RunSegment => makeSegment("p", "sys", { x: 0, y: 0, z: 9_000 }, { x: lengthMm, y: 0, z: 9_000 }, { diameterMm: 200 });
  const piece = (fromMm: number, toMm: number, fromElevationMm = 10_000, toElevationMm = fromElevationMm) => ({ fromMm, toMm, fromElevationMm, toElevationMm });
  const never = (): number => { throw new Error("an exact profile was given, so nothing is sampled"); };
  const cover = (lengthMm: number, surfaceProfile: readonly ReturnType<typeof piece>[], minCoverMm = 600) =>
    evaluateRunCoverDepth(pipe(lengthMm), never, { surfaceProfile, minCoverMm });

  it("finds a ditch that metre stations step over", () => {
    const ditch = [piece(0, 3_200), piece(3_200, 3_500, 10_000, 9_200), piece(3_500, 3_800, 9_200, 10_000), piece(3_800, 10_000)];
    const at = (x: number): number => { const p = ditch.find((q) => x <= q.toMm)!; return p.fromElevationMm + ((x - p.fromMm) / (p.toMm - p.fromMm)) * (p.toElevationMm - p.fromElevationMm); };
    expect(evaluateRunCoverDepth(pipe(10_000), at, { minCoverMm: 600 })).toMatchObject({ minCoverMm: 900, meetsMinCover: true });

    const res = cover(10_000, ditch);
    expect(res).toMatchObject({ minCoverMm: 100, maxCoverMm: 900, minCoverStationMm: 3_500, minCoverPointMm: { x: 3_500, y: 0 }, uncoveredLengthMm: 0, meetsMinCover: false });
    expect(res.minTrenchDepthMm).toBe(300);
    expect(res.maxTrenchDepthMm).toBe(1_100);
  });

  it("reads both sides of a step in the ground", () => {
    expect(cover(4_000, [piece(0, 1_500), piece(1_500, 1_600, 9_300), piece(1_600, 4_000)])).toMatchObject({ minCoverMm: 200, minCoverStationMm: 1_500, meetsMinCover: false });
  });

  it("does not call missing ground a pass, wherever it is, and ignores a rounding sliver", () => {
    expect(cover(4_000, [piece(0, 1_200), piece(1_700, 4_000)])).toMatchObject({ minCoverMm: 900, uncoveredLengthMm: 500, meetsMinCover: null });
    expect(cover(4_000, [piece(300, 4_000)])).toMatchObject({ uncoveredLengthMm: 300, meetsMinCover: null });
    expect(cover(4_000, [piece(0, 3_900)])).toMatchObject({ uncoveredLengthMm: 100, meetsMinCover: null });
    expect(cover(4_000, [])).toMatchObject({ minCoverMm: null, uncoveredLengthMm: 4_000, meetsMinCover: null });
    expect(cover(4_000, [piece(0, 1_200), piece(1_700, 4_000)], 901).meetsMinCover).toBe(false);
    expect(cover(4_000, [piece(0.4, 2_000), piece(2_000.5, 3_999.8)])).toMatchObject({ uncoveredLengthMm: 0, meetsMinCover: true });
  });

  it("does not call a depth that is not a number a pass", () => {
    const flat = [piece(0, 4_000)];
    expect(evaluateRunCoverDepth(pipe(4_000), never, { surfaceProfile: flat, endInvertsMm: { startMm: NaN, endMm: 9_000 }, minCoverMm: 600 }).meetsMinCover).not.toBe(true);
    expect(evaluateRunCoverDepth(pipe(4_000), () => 10_000, { invertAt: () => NaN, minCoverMm: 600 }).meetsMinCover).not.toBe(true);
  });

  it("withholds a pass for conflicting ground on one surface, regardless of face order", () => {
    const ground = piece(0, 4_000), depression = piece(1_000, 2_000, 9_200);
    const face = (rows: typeof ground[]) => ({
      boundsMm: () => ({ minX: 0, maxX: 4_000, minY: -50, maxY: 50 }),
      elevationAt: () => null,
      profileAlong: () => rows,
    });
    const run = pipe(4_000);
    for (const rows of [[ground, depression], [depression, ground]]) {
      expect(cover(4_000, rows)).toMatchObject({ meetsMinCover: null, uncoveredLengthMm: 1_000 });
      const profile = surfaceProfileAlong([face(rows)], run.start, run.end)!;
      expect(cover(4_000, profile)).toMatchObject({ minCoverMm: 900, meetsMinCover: null, uncoveredLengthMm: 1_000 });
      expect(cover(4_000, profile, 950).meetsMinCover).toBe(false);
    }
    const invalid = piece(1_000, 2_000, NaN);
    const conflicting = { ...piece(1_000, 2_000), conflicting: true as const };
    for (const suspect of [invalid, conflicting]) {
      for (const rows of [[ground, suspect], [suspect, ground]]) {
        const profile = surfaceProfileAlong([face(rows)], run.start, run.end)!;
        expect(profile[1]).toMatchObject({ ...piece(1_000, 2_000), conflicting: true });
        expect(cover(4_000, profile)).toMatchObject({ meetsMinCover: null, uncoveredLengthMm: 1_000 });
      }
    }
    expect(surfaceProfileAlong([face([invalid])], run.start, run.end)).toEqual([]);
    const reused = surfaceProfileAlong([face([ground]), face([conflicting])], run.start, run.end)!;
    expect(cover(4_000, reused)).toMatchObject({ meetsMinCover: null, uncoveredLengthMm: 1_000 });
    expect(cover(4_000, [piece(2_000, 4_000), piece(0, 2_000)])).toMatchObject({ meetsMinCover: true, uncoveredLengthMm: 0 });
    const same = surfaceProfileAlong([face([ground, piece(1_000, 2_000)])], run.start, run.end)!;
    expect(cover(4_000, same).meetsMinCover).toBe(true);
    // Different surfaces are allowed to disagree. The caller chooses which one governs.
    const separate = [face([ground]), face([depression])];
    expect(cover(4_000, surfaceProfileAlong(separate, run.start, run.end, "highest")!).meetsMinCover).toBe(true);
    expect(cover(4_000, surfaceProfileAlong(separate, run.start, run.end, "lowest")!).meetsMinCover).toBe(false);
  });

  it("keeps the surface seam and vertical depth tolerances separate", () => {
    expect(cover(4_000, [piece(0, 1_000), piece(1_001.99, 4_000)]).meetsMinCover).toBe(true);
    expect(cover(4_000, [piece(0, 1_000), piece(1_002, 4_000)])).toMatchObject({ uncoveredLengthMm: 2, meetsMinCover: null });
    expect(cover(4_000, [piece(0, 4_000, 9_699.91)]).meetsMinCover).toBe(true);
    expect(cover(4_000, [piece(0, 4_000, 9_699.89)]).meetsMinCover).toBe(false);
  });

  it("never lets a good station hide an invalid height or an unknown invert", () => {
    expect(cover(4_000, [piece(0, 4_000, 10_000, NaN)]).meetsMinCover).toBeNull();
    const invalid = (t: number): number => t === 0.5 ? NaN : 8_900;
    const check = (minCoverMm: number) => evaluateRunCoverDepth(pipe(4_000), () => 10_000, { invertAt: invalid, minCoverMm });
    expect(check(600).meetsMinCover).toBeNull();
    expect(check(950).meetsMinCover).toBe(false);
  });

  it("uses straight end inverts with a profile, and stations when the invert may bend", () => {
    const flat = [piece(0, 10_000)];
    expect(evaluateRunCoverDepth(pipe(10_000), never, { surfaceProfile: flat, endInvertsMm: { startMm: 9_000, endMm: 9_500 }, minCoverMm: 600 }))
      .toMatchObject({ minCoverMm: 300, minCoverStationMm: 10_000, maxCoverMm: 800, meetsMinCover: false });
    const bent = evaluateRunCoverDepth(pipe(10_000), () => 10_000, { surfaceProfile: flat, invertAt: (t) => 9_000 + 700 * (1 - Math.abs(2 * t - 1)), minCoverMm: 600 });
    expect(bent).toMatchObject({ minCoverMm: 100, minCoverStationMm: 5_000 });
  });
});

describe("cross-service boundary handoffs and quantity transfer", () => {
  it("keeps quantity names as data through extraction, remapping and aggregation", () => {
    const source = (key: string) => makePart(key, 0, 0, {
      [HANDOFF_SYSTEM_KEY]: "upstream",
      [HANDOFF_TARGET_ID_KEY]: "sink",
      [`${HANDOFF_QUANTITY_PREFIX}__proto__`]: 5,
      [`${HANDOFF_QUANTITY_PREFIX}flow`]: 7,
    });
    const sink = makePart("sink", 100, 0, { [HANDOFF_SYSTEM_KEY]: "downstream" });
    const handoffs = resolveServiceHandoffs({ get: source("get"), b: source("b"), sink });
    const record = {
      get: { flow: 11, constructor: 2, toString: 4, ["__proto__"]: 6 },
      b: { flow: NaN, constructor: 3, toString: 2 },
    };
    const entries = Object.entries(record);
    const foreign: ReadonlyMap<string, Readonly<Record<string, number>>> = runInNewContext("new Map(entries)", { entries });
    for (const input of [record, new Map(entries), foreign]) {
      const result = transferQuantitiesAcrossHandoffs(handoffs, input).get("sink");
      expect(result).toEqual({ flow: 18, constructor: 5, toString: 6, ["__proto__"]: 11 });
      const mapped = transferQuantitiesAcrossHandoffs(handoffs, input, {
        mapQuantities: (_h, q) => ({ ["__proto__"]: q["flow"] ?? 0, get: q["__proto__"] ?? 0 }),
      });
      expect(mapped.get("sink")).toEqual({ ["__proto__"]: 18, get: 11 });
    }
    expect(record.get.flow).toBe(11);
  });

  it("resolves service_link and values['handoff.target_id'] handoffs across distinct systems and transfers totals", () => {
    const sysBldg = makeSystem("sys-bldg", "test.building_drain", "Building Drain");
    const sysSite = makeSystem("sys-site", "test.site_collector", "Site Collector");

    const bldgSeg = makeSegment("seg-bldg", "sys-bldg", { x: 0, y: 0, z: 0 }, { x: 5000, y: 0, z: 0 }, { flow: 45 });
    const siteSeg = makeSegment("seg-site", "sys-site", { x: 6000, y: 0, z: 0 }, { x: 20_000, y: 0, z: 0 });

    const bldgExit1 = makePart(
      "bldg-exit-1",
      5000,
      0,
      { [`${HANDOFF_QUANTITY_PREFIX}baseline_gpm`]: 10 },
      { out: { elementId: id("seg-bldg"), port: "end" } },
    );
    const bldgExit2 = makePart("bldg-exit-2", 5000, 3000, {
      [HANDOFF_TARGET_ID_KEY]: "site-mh-1",
      [HANDOFF_FROM_SYSTEM_KEY]: "test.building_drain",
      [HANDOFF_TO_SYSTEM_KEY]: "test.site_collector",
      [`${HANDOFF_QUANTITY_PREFIX}flow_gpm`]: 25,
    });
    const siteMh = makePart(
      "site-mh-1",
      6000,
      0,
      { [HANDOFF_SYSTEM_KEY]: "test.site_collector" },
      { out: { elementId: id("seg-site"), port: "start" } },
    );
    const sameSysPart = makePart("bldg-other", 1000, 0, { [HANDOFF_SYSTEM_KEY]: "test.building_drain" });

    // ServiceLink bridging bldg-exit-1 -> site-mh-1 across two distinct systems.
    const handoffLink: ServiceLink = {
      ...base,
      id: id("lnk-1"),
      kind: "service_link",
      trade: "plumbing",
      role: "feeder",
      source: { elementId: id("bldg-exit-1"), port: "out", positions: [] },
      members: [{ elementId: id("site-mh-1"), connector: "out" }],
      description: "Building exit 1 to site collector",
      design: { handoff: { quantities: { peak_gpm: 60 } } },
    };

    // Same-system ServiceLink should NOT be emitted as a cross-service handoff.
    const sameSysLink: ServiceLink = {
      ...base,
      id: id("lnk-same"),
      kind: "service_link",
      trade: "plumbing",
      role: "branch",
      source: { elementId: id("bldg-exit-1"), port: "out", positions: [] },
      members: [{ elementId: id("bldg-other"), connector: "in" }],
      description: "Internal link",
    };

    const elements: Record<string, BimElement> = Object.fromEntries(
      [sysBldg, sysSite, bldgSeg, siteSeg, bldgExit1, bldgExit2, siteMh, sameSysPart, handoffLink, sameSysLink].map((e) => [e.id, e]),
    );

    const handoffs = resolveServiceHandoffs(elements, {
      fromSystemKinds: ["test.building_drain"],
      toSystemKinds: ["test.site_collector"],
    });
    expect(handoffs).toHaveLength(2);

    const h1 = handoffs.find((h) => h.linkId === "lnk-1");
    const h2 = handoffs.find((h) => h.fromElementId === "bldg-exit-2");
    expect(h1).toEqual({
      linkId: "lnk-1",
      fromElementId: "bldg-exit-1",
      fromSystemKind: "test.building_drain",
      toElementId: "site-mh-1",
      toSystemKind: "test.site_collector",
      quantities: { baseline_gpm: 10, peak_gpm: 60 },
    });
    expect(h2).toEqual({
      linkId: "handoff:bldg-exit-2->site-mh-1",
      fromElementId: "bldg-exit-2",
      fromSystemKind: "test.building_drain",
      toElementId: "site-mh-1",
      toSystemKind: "test.site_collector",
      quantities: { flow_gpm: 25 },
    });

    // Dynamic upstream totals merge over static quantities and sum across both handoffs landing on site-mh-1.
    const upstreamTotals = new Map([
      ["bldg-exit-1", { flow_gpm: 80 }],
      ["bldg-exit-2", { flow_gpm: 40 }],
    ]);
    const transferred = transferQuantitiesAcrossHandoffs(handoffs, upstreamTotals);
    expect(transferred.get("site-mh-1")).toEqual({
      baseline_gpm: 10,
      peak_gpm: 60,
      flow_gpm: 120,
    });

    // A readonly map supplied by another realm has a different Map constructor.
    const otherRealm: typeof upstreamTotals = runInNewContext("new Map(entries)", { entries: [...upstreamTotals] });
    expect(transferQuantitiesAcrossHandoffs(handoffs, otherRealm)).toEqual(transferred);
    expect(transferQuantitiesAcrossHandoffs(handoffs, { ...Object.fromEntries(upstreamTotals), get: {} })).toEqual(transferred);

    // Optional mapQuantities converts gpm -> cfs cleanly across the boundary.
    const GPM_PER_CFS = 448.831;
    const inCfs = transferQuantitiesAcrossHandoffs(handoffs, upstreamTotals, {
      mapQuantities: (_h, q) => ({ flow_cfs: (q["flow_gpm"] ?? 0) / GPM_PER_CFS }),
    });
    expect(inCfs.get("site-mh-1")?.["flow_cfs"]).toBeCloseTo(120 / GPM_PER_CFS, 6);
  });
});
