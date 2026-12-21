/**
 * @jest-environment node
 *
 * A plumb rectangular run takes its width from the part connectors it joins.
 *
 * Before: a riser only asked the runs and fittings it joined which way its
 * width lies. A drop routed straight from one part's opening into another's
 * (a rooftop unit's supply into the fitting below it) joins neither, so it
 * fell back to plan north-south and sat a quarter turn off both openings
 * whenever their width ran east-west, in 3D, in plan and in clash geometry.
 */
import {
  DEFAULT_SETTINGS,
  fittingBody,
  planCommit,
  ringPoint,
  riserWidthAxis,
  RISER_DEFAULT_WIDTH_AXIS,
  routeJoinFace,
  segmentRings,
  segmentWidthAxis,
  validateModel,
  type Command,
  type ModelState,
  type PartTypeDefinition,
  type Ring,
  type RunFitting,
  type RunPoint,
  type RunSegment,
  type RunSize,
} from "../src";
import { drawRunSegment } from "../src/drawing/runs";
import { elementSolid } from "../src/drawing/solids";

const FT = 304.8;
const IN = 25.4;
const SA = { id: "sa", kind: "supply_air" as const };
const WIDE: RunSize = { shape: "rect", width: 24 * IN, height: 12 * IN };
const TURNED: RunSize = { shape: "rect", width: 12 * IN, height: 24 * IN };
const SMALL: RunSize = { shape: "rect", width: 18 * IN, height: 10 * IN };

type Axis = readonly [number, number, number];

/** A box with one rectangular 24" x 12" duct opening, on its underside or its top. */
function boxType(name: string, face: "bottom" | "top", widthAxis: Axis | undefined, systemKind: "supply_air" = "supply_air"): PartTypeDefinition {
  return {
    familyName: name,
    typeName: name,
    category: "mechanical_equipment",
    typeParams: [],
    typeValues: {},
    instanceParams: [],
    connectors: [{
      id: face === "bottom" ? "supply" : "feed",
      label: face === "bottom" ? "Supply air" : "Feed",
      domain: "duct",
      systemKind,
      position: [0, 0, face === "bottom" ? 0 : 12 * IN],
      direction: [0, 0, face === "bottom" ? -1 : 1],
      shape: "rect",
      width: 24 * IN,
      height: 12 * IN,
      flowDirection: face === "bottom" ? "out" : "in",
      ...(widthAxis ? { widthAxis: [...widthAxis] as [number, number, number] } : {}),
    }],
    geometry: [{ kind: "box", center: [0, 0, 6 * IN], size: [30 * IN, 30 * IN, 12 * IN] }],
    symbol: [{ kind: "rect", center: [0, 0], size: [30 * IN, 30 * IN] }],
    tagFields: ["mark"],
    source: { kind: "builtin", libraryVersion: "test" },
  };
}

function commit(model: ModelState, command: Command): ModelState {
  const d = planCommit(model, [], { idempotencyKey: `t-${model.revision}-key`, baseRevision: model.revision, actor: { id: "t", name: "T", kind: "human" }, command });
  if (!d.ok) throw new Error(d.error.message);
  return d.model;
}

interface Placing {
  /** Local width axis of the unit's and the fitting's openings. */
  readonly unitAxis?: Axis;
  readonly fittingAxis?: Axis;
  readonly unitRotationDeg?: number;
  readonly fittingRotationDeg?: number;
  readonly fittingMount?: "turned_over";
}

/** RTU-1 with its supply opening at 12 ft, and a drop fitting right below it with its feed at 8 ft. */
function unitOverFitting(p: Placing = {}): ModelState {
  let m: ModelState = { modelId: "drop", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = commit(m, { type: "create_level", levelId: "lvl-1", name: "Level 1", elevationMm: 0 });
  m = commit(m, {
    type: "place_part", partId: "rtu", typeId: "pt-rtu", partType: boxType("Rooftop unit", "bottom", "unitAxis" in p ? p.unitAxis : [1, 0, 0]),
    levelId: "lvl-1", position: { x: 0, y: 0 }, offsetMm: 12 * FT, rotationDeg: p.unitRotationDeg ?? 0, mark: "RTU-1",
  });
  const turned = p.fittingMount === "turned_over";
  m = commit(m, {
    type: "place_part", partId: "drop", typeId: "pt-drop", partType: boxType("Drop fitting", turned ? "bottom" : "top", "fittingAxis" in p ? p.fittingAxis : [1, 0, 0]),
    levelId: "lvl-1", position: { x: 0, y: 0 }, offsetMm: turned ? 8 * FT : 7 * FT, rotationDeg: p.fittingRotationDeg ?? 0, mark: "DF-1",
    ...(turned ? { mount: "turned_over" as const } : {}),
  });
  return m;
}

function drop(m: ModelState, size: RunSize, toId = "feed"): ModelState {
  return commit(m, {
    type: "route_run", idPrefix: "d", levelId: "lvl-1", domain: "duct", size, elevationMm: 10 * FT, system: SA, points: [],
    from: { kind: "part", partId: "rtu", connectorId: "supply" }, to: { kind: "part", partId: "drop", connectorId: toId },
  });
}

function segments(m: ModelState): RunSegment[] {
  return Object.values(m.elements).filter((e): e is RunSegment => e.kind === "run_segment");
}
function fittings(m: ModelState): RunFitting[] {
  return Object.values(m.elements).filter((e): e is RunFitting => e.kind === "run_fitting");
}
function onlySegment(m: ModelState): RunSegment {
  const all = segments(m);
  if (all.length !== 1) throw new Error(`expected one segment, got ${all.length}`);
  return all[0]!;
}

function expectAxis(v: RunPoint, expected: RunPoint): void {
  // A width axis has no sign.
  const s = Math.sign(v.x * expected.x + v.y * expected.y + v.z * expected.z) || 1;
  expect(v.x * s).toBeCloseTo(expected.x, 4);
  expect(v.y * s).toBeCloseTo(expected.y, 4);
  expect(v.z * s).toBeCloseTo(expected.z, 4);
}

/** Half-extents of a section in plan east-west and north-south. */
function planExtent(r: Ring): { x: number; y: number } {
  const pts = [0, 1, 2, 3].map((k) => ringPoint(r, Math.PI / 4 + (k * Math.PI) / 2));
  return { x: Math.max(...pts.map((q) => Math.abs(q.x - r.center.x))), y: Math.max(...pts.map((q) => Math.abs(q.y - r.center.y))) };
}

const X: RunPoint = { x: 1, y: 0, z: 0 };
const Y: RunPoint = { x: 0, y: 1, z: 0 };

describe("a drop between two part connectors takes its width from the openings", () => {
  it("openings 24\" wide east-west: the 24\" x 12\" drop is drawn 24\" east-west, in 3D and in plan", () => {
    const m = drop(unitOverFitting(), WIDE);
    const riser = onlySegment(m);
    expect(fittings(m)).toEqual([]);
    expect(riser.links.start).toEqual({ elementId: "rtu", port: "supply" });
    expect(riser.links.end).toEqual({ elementId: "drop", port: "feed" });
    expect(riser.widthAxis).toBeUndefined();

    expectAxis(segmentWidthAxis(m.elements, riser), X);
    const rings = segmentRings(m.elements, riser);
    for (const r of [rings.start, rings.end]) {
      expect(planExtent(r).x).toBeCloseTo(12 * IN, 3);
      expect(planExtent(r).y).toBeCloseTo(6 * IN, 3);
    }

    // Plan: the drop's rectangle seen from above is the same section.
    const plan: Array<{ x: number; y: number }> = [];
    drawRunSegment(m, riser, (a, b) => { plan.push(a, b); }, null, 48);
    const planSpan = (k: "x" | "y") => Math.max(...plan.map((q) => q[k])) - Math.min(...plan.map((q) => q[k]));
    expect(planSpan("x")).toBeCloseTo(24 * IN, 3);
    expect(planSpan("y")).toBeCloseTo(12 * IN, 3);

    // The solid that 3D views and sections read.
    const solid = elementSolid(m, riser, 0);
    const pts = (solid?.pieces ?? []).flatMap((piece) => [...piece.r0, ...piece.r1]);
    expect(pts.length).toBeGreaterThan(0);
    const span = (k: "x" | "y") => Math.max(...pts.map((q) => q[k])) - Math.min(...pts.map((q) => q[k]));
    expect(span("x")).toBeCloseTo(24 * IN, 3);
    expect(span("y")).toBeCloseTo(12 * IN, 3);
    expect(validateModel(m)).toEqual([]);
  });

  it("openings 24\" wide north-south keep the drop north-south (a control: this already worked)", () => {
    const m = drop(unitOverFitting({ unitAxis: [0, 1, 0], fittingAxis: [0, 1, 0] }), WIDE);
    expectAxis(segmentWidthAxis(m.elements, onlySegment(m)), Y);
  });

  it("turns with the part: both parts placed at 30° carry the drop's width to 30°", () => {
    const m = drop(unitOverFitting({ unitRotationDeg: 30, fittingRotationDeg: 30 }), WIDE);
    expectAxis(segmentWidthAxis(m.elements, onlySegment(m)), { x: Math.cos(Math.PI / 6), y: Math.sin(Math.PI / 6), z: 0 });
  });

  it("reads the width through the part's mount: a fitting turned over still meets the drop", () => {
    const m = drop(unitOverFitting({ fittingMount: "turned_over" }), WIDE, "supply");
    const riser = onlySegment(m);
    expect(riser.links.end).toEqual({ elementId: "drop", port: "supply" });
    expectAxis(segmentWidthAxis(m.elements, riser), X);
  });

  it("a drop sized the other way round (12\" x 24\") is turned so its section still covers the opening", () => {
    for (const [axis, expected, wide] of [[[1, 0, 0], Y, "x"], [[0, 1, 0], X, "y"]] as const) {
      const m = drop(unitOverFitting({ unitAxis: axis, fittingAxis: axis }), TURNED);
      const riser = onlySegment(m);
      expect(fittings(m)).toEqual([]);
      // Its 12" width lies across the opening's width, so its 24" height lies along it.
      expectAxis(segmentWidthAxis(m.elements, riser), expected);
      const r = planExtent(segmentRings(m.elements, riser).start);
      expect(r[wide]).toBeCloseTo(12 * IN, 3);
      expect(r[wide === "x" ? "y" : "x"]).toBeCloseTo(6 * IN, 3);
    }
  });

  it("a smaller drop meets each opening through a transition that carries the opening's width", () => {
    const m = drop(unitOverFitting(), SMALL);
    const all = segments(m);
    expect(all).toHaveLength(1);
    const riser = all[0]!;
    const trans = fittings(m);
    expect(trans.map((f) => f.fittingType)).toEqual(["transition", "transition"]);
    expectAxis(segmentWidthAxis(m.elements, riser), X);
    for (const f of trans) {
      const body = fittingBody(m.elements, f);
      for (const r of body.tubes.flatMap((t) => t.rings)) {
        // Every station of the transition is wider east-west than north-south.
        expect(planExtent(r).x).toBeGreaterThan(planExtent(r).y);
      }
      // The big end is the opening: 24" east-west by 12" north-south.
      const big = body.tubes.flatMap((t) => t.rings).reduce((a, b) => (planExtent(a).x >= planExtent(b).x ? a : b));
      expect(planExtent(big).x).toBeCloseTo(12 * IN, 1);
      expect(planExtent(big).y).toBeCloseTo(6 * IN, 1);
    }
  });

  it("an open-ended drop out of a unit is drawn on the unit's opening, and the next route joins that face", () => {
    const base = unitOverFitting();
    const m = commit(base, {
      type: "route_run", idPrefix: "d", levelId: "lvl-1", domain: "duct", size: WIDE, elevationMm: 10 * FT, system: SA,
      points: [{ x: 0, y: 0, elevationMm: 10 * FT }], from: { kind: "part", partId: "rtu", connectorId: "supply" },
    });
    const riser = onlySegment(m);
    expectAxis(segmentWidthAxis(m.elements, riser), X);
    const face = routeJoinFace(m.elements, { kind: "run_end", elementId: riser.id, port: "end" });
    expect(face).not.toBeNull();
    expect(planExtent(face!.ring).x).toBeCloseTo(12 * IN, 3);
  });

  it("a saved width axis on the segment still wins, and openings that declare no width leave the default", () => {
    const m = drop(unitOverFitting(), WIDE);
    const riser = onlySegment(m);
    expectAxis(segmentWidthAxis(m.elements, { ...riser, widthAxis: { x: 0, y: 1, z: 0 } }), Y);

    const bare = drop(unitOverFitting({ unitAxis: undefined, fittingAxis: undefined }), WIDE);
    expect(riserWidthAxis(bare.elements, onlySegment(bare))).toBeNull();
    expect(segmentWidthAxis(bare.elements, onlySegment(bare))).toEqual(RISER_DEFAULT_WIDTH_AXIS);
  });

  it("where the two openings disagree, the one the drop starts from decides", () => {
    const m = drop(unitOverFitting({ fittingAxis: [0, 1, 0] }), WIDE);
    expectAxis(segmentWidthAxis(m.elements, onlySegment(m)), X);
  });
});
