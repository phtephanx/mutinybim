/**
 * @jest-environment node
 *
 * The clash body of a plumb rectangular or flat-oval duct has the section the
 * kernel draws it with (`segmentRings`: 3D, sheets, plan and IFC), not one
 * turned to put its width along X.
 *
 * A 24 x 12 in. supply drop stands at the origin from 9 ft down to 2 ft. A
 * riser has no level of its own, so its width axis comes from its own
 * `widthAxis`, else the elbow into it or the riser it continues, else +Y.
 * Standing alone, the drop is 12 in. along X and 24 in. along Y. A 6 in.
 * round return riser 12 in. off its centre is then 3 in. clear on the X side
 * and 3 in. inside it on the Y side. With the section turned to X, as the
 * check read it before, each answer was the other way round: a false error
 * on one side and a real clash missed on the other.
 */
// SPDX-License-Identifier: Apache-2.0
import { fittingBody, ringPoint, segmentRings, withUpgradePolicy, type ModelState, type RunSegment, type RunSize } from "@permitzip/bim-kernel";
import { elementShape } from "../src";
import { config, engineFor, FT, IN, Model, RETURN, SUPPLY } from "./fixtures";

type Flat = Extract<RunSize, { shape: "rect" | "oval" }>;
const RECT: Flat = { shape: "rect", width: 24 * IN, height: 12 * IN };
const OVAL: Flat = { shape: "oval", width: 24 * IN, height: 12 * IN };
const TOP = 9 * FT;
const FOOT = 2 * FT;

/** The drop alone: plumb at the origin, joined to nothing. */
function drop(m: Model, size: Flat = RECT): void {
  m.ok({ type: "route_run", idPrefix: "drop", levelId: "lvl-1", domain: "duct", system: SUPPLY, size, elevationMm: TOP, points: [{ x: 0, y: 0 }, { x: 0, y: 0, elevationMm: FOOT }] });
}

/** A level leg from `from` to the origin, then the drop: the elbow into the riser turns its section. */
function legThenDrop(m: Model, from: { x: number; y: number }): void {
  m.ok({ type: "route_run", idPrefix: "ell", levelId: "lvl-1", domain: "duct", system: SUPPLY, size: RECT, elevationMm: TOP, points: [from, { x: 0, y: 0 }, { x: 0, y: 0, elevationMm: FOOT }] });
}

/** A 6 in. round return riser beside the drop, short of the level leg above it. */
function returnRiser(m: Model, at: { x: number; y: number }): void {
  m.ok({ type: "route_run", idPrefix: "ret", levelId: "lvl-1", domain: "duct", system: RETURN, size: { shape: "round", diameter: 6 * IN }, elevationMm: 7 * FT, points: [at, { ...at, elevationMm: 3 * FT }] });
}

const clashes = (model: ModelState) =>
  engineFor(model).check({ config: config({ ruleset: "coordination" }) }).filter((f) => f.rule.startsWith("clash-"));

const segment = (model: ModelState, id: string): RunSegment => {
  const el = model.elements[id];
  if (el?.kind !== "run_segment") throw new Error(`Missing run ${id}.`);
  return el;
};

/** How wide the clash body is along X and Y, in inches. */
function checked(model: ModelState, id: string): { x: number; y: number } {
  const el = model.elements[id];
  const points = (el ? elementShape(model.elements, el, () => null)?.pieces().flatMap((piece) => piece.points) : undefined) ?? [];
  const span = (of: (p: { x: number; y: number }) => number) => (Math.max(...points.map(of)) - Math.min(...points.map(of))) / IN;
  return { x: span((p) => p.x), y: span((p) => p.y) };
}

/** The same of the section the kernel draws the run with (the corners of its `segmentRings`), in inches. */
function drawn(model: ModelState, id: string): { x: number; y: number } {
  const { start } = segmentRings(model.elements, segment(model, id));
  const corners = [1, 3, 5, 7].map((k) => ringPoint(start, (k * Math.PI) / 4));
  const span = (of: (p: { x: number; y: number }) => number) => (Math.max(...corners.map(of)) - Math.min(...corners.map(of))) / IN;
  return { x: span((p) => p.x), y: span((p) => p.y) };
}

function expectSection(model: ModelState, id: string, x: number, y: number): void {
  const body = checked(model, id);
  const mesh = drawn(model, id);
  expect(body.x).toBeCloseTo(x, 4);
  expect(body.y).toBeCloseTo(y, 4);
  expect(body.x).toBeCloseTo(mesh.x, 6);
  expect(body.y).toBeCloseTo(mesh.y, 6);
}

describe("a plumb flat-sided duct is clash-checked in the section it is drawn with", () => {
  describe.each([["rectangular", RECT], ["flat-oval", OVAL]] as const)("a %s drop standing alone", (_name, size) => {
    it("clears a riser 3 in. past its narrow side, which the section turned to X would hit: no finding", () => {
      const m = new Model();
      drop(m, size);
      returnRiser(m, { x: 12 * IN, y: 0 });
      expect(clashes(m.head)).toEqual([]);
    });

    it("hits a riser 3 in. inside its wide side, which the section turned to X would miss: a hard clash", () => {
      const m = new Model();
      drop(m, size);
      returnRiser(m, { x: 0, y: 12 * IN });
      expect(clashes(m.head)).toMatchObject([{ rule: "clash-hard", severity: "error", elementIds: expect.arrayContaining(["drop-s1", "ret-s1"]) }]);
    });
  });

  it("a drop joined to nothing has its width along Y, as it is drawn", () => {
    const m = new Model();
    drop(m);
    expectSection(m.head, "drop-s1", 12, 24);
  });

  it("an explicit widthAxis turns the section, and the two risers trade places", () => {
    const turned = (at: { x: number; y: number }) => {
      const m = new Model();
      drop(m);
      m.put({ ...segment(m.head, "drop-s1"), widthAxis: { x: 1, y: 0, z: 0 } });
      returnRiser(m, at);
      return m.head;
    };
    expectSection(turned({ x: 12 * IN, y: 0 }), "drop-s1", 24, 12);
    expect(clashes(turned({ x: 12 * IN, y: 0 }))).toMatchObject([{ rule: "clash-hard", elementIds: expect.arrayContaining(["drop-s1", "ret-s1"]) }]);
    expect(clashes(turned({ x: 0, y: 12 * IN }))).toEqual([]);
  });

  it("an explicit widthAxis off the grid turns the section with it", () => {
    const m = new Model();
    drop(m);
    m.put({ ...segment(m.head, "drop-s1"), widthAxis: { x: Math.cos(Math.PI / 6), y: Math.sin(Math.PI / 6), z: 0 } });
    // 24 in. along the axis 30 degrees off X and 12 in. square to it.
    const x = 24 * Math.cos(Math.PI / 6) + 12 * Math.sin(Math.PI / 6);
    const y = 24 * Math.sin(Math.PI / 6) + 12 * Math.cos(Math.PI / 6);
    const shape = elementShape(m.head.elements, segment(m.head, "drop-s1"), () => null);
    // A candidate touching only the rotated corner must survive the broad phase.
    expect(shape?.box.max.x).toBeGreaterThanOrEqual(x * IN / 2);
    expectSection(m.head, "drop-s1", x, y);
    // The return begins 12.5 inches east of centre, beyond half the nominal 24-inch width.
    returnRiser(m, { x: 15.5 * IN, y: IN });
    expect(clashes(m.head)).toMatchObject([{ rule: "clash-hard", elementIds: expect.arrayContaining(["drop-s1", "ret-s1"]) }]);
  });

  it("a riser takes its width from the elbow that turns into it", () => {
    // The level leg carries its width level and square to its travel; the elbow turns the duct on its height.
    const fromWest = new Model();
    legThenDrop(fromWest, { x: -10 * FT, y: 0 });
    expectSection(fromWest.head, "ell-s2", 12, 24);
    returnRiser(fromWest, { x: 12 * IN, y: 0 });
    expect(clashes(fromWest.head)).toEqual([]);

    const fromSouth = new Model();
    legThenDrop(fromSouth, { x: 0, y: -10 * FT });
    expectSection(fromSouth.head, "ell-s2", 24, 12);
    returnRiser(fromSouth, { x: 12 * IN, y: 0 });
    expect(clashes(fromSouth.head)).toMatchObject([{ rule: "clash-hard", elementIds: expect.arrayContaining(["ell-s2", "ret-s1"]) }]);
  });

  it("a round drop reads the same at any turn", () => {
    const m = new Model();
    m.ok({ type: "route_run", idPrefix: "drop", levelId: "lvl-1", domain: "duct", system: SUPPLY, size: { shape: "round", diameter: 12 * IN }, elevationMm: TOP, points: [{ x: 0, y: 0 }, { x: 0, y: 0, elevationMm: FOOT }] });
    const body = checked(m.head, "drop-s1");
    expect(body.x).toBeCloseTo(12, 6);
    expect(body.y).toBeCloseTo(12, 6);
  });
});

describe("a drop through a framed roof opening", () => {
  // A cap slab on the roof with one opening `x` by `y` in. about the origin, and the drop through it.
  function through(x: number, y: number): ModelState {
    return withUpgradePolicy(() => true, () => {
      const m = new Model();
      const ring = (hx: number, hy: number) => [{ x: -hx, y: -hy }, { x: hx, y: -hy }, { x: hx, y: hy }, { x: -hx, y: hy }];
      m.ok({ type: "create_element", elementId: "cap", kind: "slab", levelId: "lvl-roof", size: { thicknessMm: 8 * IN },
        placement: { kind: "area", outline: ring(6 * FT, 6 * FT), holes: [ring((x / 2) * IN, (y / 2) * IN)] } });
      m.ok({ type: "route_run", idPrefix: "drop", levelId: "lvl-roof", domain: "duct", system: SUPPLY, size: RECT, elevationMm: 2 * FT, points: [{ x: 0, y: 0 }, { x: 0, y: 0, elevationMm: -4 * FT }] });
      return m.head;
    });
  }

  it("2 in. clear on every side is no clash, though the section turned to X would stand 4 in. into the frame", () => {
    expect(clashes(through(16, 28))).toEqual([]);
  });

  it("the same opening turned a quarter turn is too small: a hard clash with the slab", () => {
    expect(clashes(through(28, 16))).toMatchObject([{ rule: "clash-hard", severity: "error", elementIds: expect.arrayContaining(["drop-s1", "cap"]) }]);
  });
});

describe("the warm index follows a riser's turn", () => {
  it("re-reads a riser when the elbow into it changes, though the riser's own record does not", () => {
    const m = new Model();
    legThenDrop(m, { x: -10 * FT, y: 0 });
    returnRiser(m, { x: 12 * IN, y: 0 });
    const engine = engineFor(m.head);
    const check = () => engine.check({ config: config({ ruleset: "coordination" }) }).filter((f) => f.rule.startsWith("clash-"));
    expect(check()).toEqual([]);

    // The leg now comes in from the south: only the leg and the elbow are rewritten.
    const riser = segment(m.head, "ell-s2");
    const leg = segment(m.head, "ell-s1");
    const elbow = m.head.elements["ell-f1"];
    if (elbow?.kind !== "run_fitting") throw new Error("Missing the elbow.");
    m.put(
      { ...leg, start: { x: 0, y: -10 * FT, z: leg.start.z } },
      { ...elbow, ports: elbow.ports.map((port) => (port.id === "a" ? { ...port, direction: { x: 0, y: -1, z: 0 } } : port)) },
    );
    expect(m.head.elements["ell-s2"]).toBe(riser);
    engine.advance(m.head, ["ell-s1", "ell-f1"]);
    const warm = check();
    expect(warm).toMatchObject([{ rule: "clash-hard", elementIds: expect.arrayContaining(["ell-s2", "ret-s1"]) }]);
    expect(warm).toEqual(clashes(m.head));
  });
});

describe("a fitting's plumb leg", () => {
  it("a tap out of the bottom of a trunk is checked with the section its body is drawn with", () => {
    // The trunk runs along Y, so the 12 x 8 in. boot under it has its 12 in. along Y. Turned to X it read 12 in. along X.
    const model = withUpgradePolicy(() => true, () => {
      const m = new Model();
      m.ok({ type: "route_run", idPrefix: "trunk", levelId: "lvl-1", domain: "duct", system: SUPPLY, size: RECT, elevationMm: 12 * FT, points: [{ x: 0, y: 0 }, { x: 0, y: 40 * FT }] });
      m.ok({ type: "route_run", idPrefix: "boot", levelId: "lvl-1", domain: "duct", system: SUPPLY, size: { shape: "rect", width: 12 * IN, height: 8 * IN }, elevationMm: 9 * FT,
        from: { kind: "run_branch", segmentId: "trunk-s1", face: "bottom" }, points: [{ x: 0, y: 20 * FT }, { x: 0, y: 20 * FT, elevationMm: 4 * FT }] });
      return m.head;
    });
    const tap = Object.values(model.elements).find((el) => el.kind === "run_fitting" && el.fittingType === "tap");
    if (tap?.kind !== "run_fitting") throw new Error("Missing the tap.");
    const rings = fittingBody(model.elements, tap).tubes.flatMap((tube) => tube.rings);
    const corners = rings.flatMap((r) => [1, 3, 5, 7].map((k) => ringPoint(r, (k * Math.PI) / 4)));
    const span = (of: (p: { x: number; y: number }) => number) => (Math.max(...corners.map(of)) - Math.min(...corners.map(of))) / IN;
    const body = checked(model, tap.id);
    expect(body.x).toBeCloseTo(8, 6);
    expect(body.y).toBeCloseTo(12, 6);
    expect(body.x).toBeCloseTo(span((p) => p.x), 6);
    expect(body.y).toBeCloseTo(span((p) => p.y), 6);
  });
});
