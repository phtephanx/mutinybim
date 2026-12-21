/**
 * #847: a pipe meant to pass through a wall, and every riser through a floor.
 *
 * One room's south wall (30 ft along x, 8 in thick) on Level 1 with a 3 ft door
 * 20 ft along it and a 6 in square wall opening 5 ft along it, its bottom at
 * 2'-9"; a floor slab at Level 2 (12 ft). Pipes cross the wall at 3 ft:
 *
 * - through the wall opening: a penetration, not a hard clash;
 * - through plain wall: still a hard clash, and the hint says how to mark it;
 * - through the door: still a hard clash (a door is filled; a pipe there hits the leaf);
 * - too big for the opening: still a hard clash;
 * - a riser from 4 ft to 16 ft through the Level 2 slab: listed as a penetration.
 */
import { OPENING_SILL_KEY, asElementId, withUpgradePolicy, type BimElement, type ModelState } from "@permitzip/bim-kernel";
import { openVoidCrossing } from "../src/rules/packs/coordination";
import { config, engineFor, FT, IN, Model } from "./fixtures";

const CW = { id: "sys-cw", kind: "domestic_cold_water", name: "Cold water" } as const;
const PIPE_1 = { shape: "pipe", nominalMm: 1 * IN, material: "copper" } as const;

function slab(): BimElement {
  // The store's slab record; the fixture has no slab authoring command (Model.put).
  return {
    id: asElementId("slab-2"), kind: "slab", version: 1, authoredRev: {}, name: "Level 2 floor",
    partition: { level: "Level 2", zone: "Z1", discipline: "structure" },
    outline: [{ x: 0, y: 0 }, { x: 30 * FT, y: 0 }, { x: 30 * FT, y: 20 * FT }, { x: 0, y: 20 * FT }], thickness: 250,
  } as unknown as BimElement;
}

function room(pipes: Array<{ id: string; x: number; size?: object; skew?: number }>, riser = false, holeHalfMm?: number, wrapMm = 0): ModelState {
  return withUpgradePolicy(() => true, () => {
    const m = new Model();
    m.ok({ type: "create_level", levelId: "lvl-2", name: "Level 2", elevationMm: 12 * FT });
    m.ok({ type: "create_element", elementId: "w", kind: "wall", levelId: "lvl-1", size: { thicknessMm: 8 * IN, heightMm: 12 * FT }, placement: { kind: "line", start: { x: 0, y: 0 }, end: { x: 30 * FT, y: 0 } } });
    m.ok({ type: "create_hosted", elementId: "d1", kind: "opening", openingType: "door", mark: "D1", hostId: "w", s: 20 * FT, side: 1, size: { widthMm: 3 * FT, heightMm: 7 * FT } });
    m.ok({ type: "create_hosted", elementId: "sl1", kind: "opening", openingType: "opening", mark: "SL-1", hostId: "w", s: 5 * FT, side: 1, size: { widthMm: 6 * IN, heightMm: 6 * IN }, values: { [OPENING_SILL_KEY]: 33 * IN } });
    for (const p of pipes) {
      m.ok({ type: "route_run", idPrefix: p.id, levelId: "lvl-1", domain: "pipe", ...(wrapMm ? { insulation: { kind: "wrap" as const, thicknessMm: wrapMm } } : {}), size: (p.size ?? PIPE_1) as never, elevationMm: 3 * FT, system: CW, points: [{ x: (p.x - (p.skew ?? 0)) * FT, y: -3 * FT }, { x: (p.x + (p.skew ?? 0)) * FT, y: 3 * FT }] });
    }
    if (riser) {
      if (holeHalfMm === undefined) m.put(slab());
      else {
        const ring = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
        const hole = ring(25 * FT - holeHalfMm, 15 * FT - holeHalfMm, 2 * holeHalfMm, 2 * holeHalfMm);
        m.ok({ type: "create_element", elementId: "slab-2", kind: "slab", levelId: "lvl-2", size: { thicknessMm: 250 },
          placement: { kind: "area", outline: ring(0, 0, 30 * FT, 20 * FT), holes: [hole] } });
      }
      m.ok({ type: "route_run", idPrefix: "riser", levelId: "lvl-1", domain: "pipe", ...(wrapMm ? { insulation: { kind: "wrap" as const, thicknessMm: wrapMm } } : {}), size: PIPE_1, elevationMm: 4 * FT, system: CW, points: [{ x: 25 * FT, y: 15 * FT, elevationMm: 4 * FT }, { x: 25 * FT, y: 15 * FT, elevationMm: 16 * FT }] });
    }
    return m.head;
  });
}

function findings(model: ModelState, prefix: string) {
  return engineFor(model)
    .check({ config: config({ ruleset: "issue" }) })
    .filter((f) => f.elementIds.some((id) => id.startsWith(prefix)))
    .map((f) => ({ rule: f.rule, severity: f.severity, message: f.message, hint: f.fix?.hint ?? "" }));
}

describe("#847 penetrations", () => {
  it("a pipe through a wall opening is a penetration, not a hard clash", () => {
    const got = findings(room([{ id: "through-opening", x: 5 }]), "through-opening");
    expect(got.filter((f) => f.rule === "clash-hard")).toEqual([]);
    const pen = got.filter((f) => f.rule === "penetration");
    expect(pen).toHaveLength(1);
    expect(pen[0]).toMatchObject({ severity: "info" });
    expect(pen[0]!.message).toMatch(/passes through wall .* at opening SL-1/);
  });

  it("accepts a run that ends inside the wall in the opening, and refuses one that ends beside it", () => {
    const m = room([{ id: "edge", x: 5 }]);
    const wall = m.elements["w"];
    const run = Object.values(m.elements).find((e) => e.kind === "run_segment");
    if (wall?.kind !== "wall" || run?.kind !== "run_segment") throw new Error("Missing wall or run");
    const fit = (short: number, dx = 0) => openVoidCrossing(m, { ...run, start: { ...run.start, x: run.start.x + dx }, end: { ...run.end, x: run.end.x + dx, y: wall.thickness / 2 - short } }, wall, 0);
    expect(fit(0.5)).not.toBeNull();
    expect(fit(0.51)).not.toBeNull();
    expect(fit(wall.thickness / 2)).not.toBeNull();
    expect(fit(0.51, 3 * IN)).toBeNull();
  });

  it("a pipe through plain wall stays a hard clash, and the hint says how to mark an intended crossing", () => {
    const got = findings(room([{ id: "through-wall", x: 10 }]), "through-wall");
    const hard = got.filter((f) => f.rule === "clash-hard");
    expect(hard).toHaveLength(1);
    expect(hard[0]!.hint).toMatch(/wallOpening/);
    expect(got.filter((f) => f.rule === "penetration")).toEqual([]);
  });

  it("a pipe through a door stays a hard clash: a door is filled", () => {
    const got = findings(room([{ id: "through-door", x: 20 }]), "through-door");
    expect(got.filter((f) => f.rule === "clash-hard")).toHaveLength(1);
    expect(got.filter((f) => f.rule === "penetration")).toEqual([]);
  });

  it("a run too big for the opening stays a hard clash", () => {
    const got = findings(room([{ id: "too-big", x: 5, size: { shape: "pipe", nominalMm: 8 * IN, material: "copper" } }]), "too-big");
    expect(got.filter((f) => f.rule === "clash-hard")).toHaveLength(1);
    expect(got.filter((f) => f.rule === "penetration")).toEqual([]);
  });

  it("checks both wall faces when the pipe passes at 45 degrees", () => {
    const got = findings(room([{ id: "skew", x: 5, skew: 3 }]), "skew");
    expect(got.filter((f) => f.rule === "clash-hard")).toHaveLength(1);
    expect(got.filter((f) => f.rule === "penetration")).toEqual([]);
  });

  it("a clean slab cut has no residual concrete or uncut floor warning", () => {
    const got = findings(room([], true, 50), "riser");
    expect(got.filter((f) => f.rule.startsWith("clash-") || f.rule === "penetration")).toEqual([]);
  });

  it("a riser clipping the cut rim by less than the architectural tolerance is a hard clash", () => {
    const got = findings(room([], true, 10), "riser");
    expect(got.filter((f) => f.rule === "clash-hard")).toHaveLength(1);
    expect(got.filter((f) => f.rule === "penetration")).toEqual([]);
  });

  it("a riser through a floor slab is listed; before #847 nothing reported it", () => {
    const got = findings(room([], true), "riser");
    const pen = got.filter((f) => f.rule === "penetration");
    expect(pen).toHaveLength(1);
    expect(pen[0]!.message).toMatch(/passes through floor/);
  });
});

// No category, name or mark identifies this hollow extrusion as a sleeve.
function insert(model: ModelState, x: number, vertical = false): ModelState {
  const m = new Model(false);
  m.head = model;
  const circle = (id: string, radius: number) => ({
    id, name: id, plane: "base", points: [{ id: id + "_center", u: 0, v: 0 }],
    entities: [{ kind: "circle" as const, id: id + "_loop", center: id + "_center", radius }],
    constraints: [{ kind: "fix" as const, point: id + "_center", u: 0, v: 0 }],
  });
  withUpgradePolicy(() => true, () => m.ok({
    type: "place_part", partId: "insert", typeId: "insert-type", levelId: "lvl-1", mark: "A",
    position: { x, y: vertical ? 15 * FT : 0 }, offsetMm: vertical ? 12 * FT - 125 : 3 * FT,
    ...(vertical ? {} : { mount: "on_side" as const, rotationDeg: 90 }),
    partType: {
      familyName: "Tube", typeName: "80", category: "generic", typeParams: [], typeValues: {},
      instanceParams: [], connectors: [], geometry: [], symbol: [], tagFields: ["mark"],
      source: { kind: "builtin", libraryVersion: "test" },
      model: {
        id: "tube", referencePlanes: [], planDisplay: "model", types: [],
        sketches: [circle("outer", 40), circle("inner", 28)],
        features: [
          { kind: "extrude", id: "stock", name: "Stock", operation: "join", sketch: "outer", start: -150, end: 150 },
          { kind: "extrude", id: "cut", name: "Cut", operation: "cut", sketch: "inner", start: -151, end: 151 },
        ],
      },
    },
  }));
  return m.head;
}

describe("#953 hollow inserts", () => {
  const clashes = (model: ModelState) => findings(model, "insert").filter((f) => f.rule.startsWith("clash-"));
  it("uses the opening station for the pipe and sleeve on a sloping wall", () => {
    const m = insert(room([{ id: "through", x: 5 }]), 5 * FT);
    const wall = m.elements["w"];
    if (wall?.kind !== "wall") throw new Error("Missing wall");
    // At 5 ft the base is zero. At the wall midpoint it is 200 mm higher.
    const sloping: ModelState = { ...m, elements: { ...m.elements, w: { ...wall, bodyProfile: [
      { atMm: 0, baseMm: -100, topMm: 3500 }, { atMm: 30 * FT, baseMm: 500, topMm: 4100 },
    ] } } };
    expect(clashes(sloping)).toEqual([]);
    expect(findings(sloping, "through").some(f => f.rule === "penetration")).toBe(true);
    const run = Object.values(sloping.elements).find(e => e.kind === "run_segment");
    const host = sloping.elements["w"]!;
    if (run?.kind !== "run_segment") throw new Error("Missing pipe");
    const shifted = (z: number) => ({ ...run, start: { ...run.start, z }, end: { ...run.end, z } });
    expect(openVoidCrossing(sloping, shifted(3 * FT + 200), host, 200)).toBeNull();
    expect(openVoidCrossing(sloping, shifted(3 * FT + 3000), host, 3200)).not.toBeNull();
  });

  it("includes product OD and insulation at wall, sleeve and floor rims", () => {
    const pipe = [{ id: "wrap", x: 5 }];
    // A one-inch copper pipe is 1.125 in OD. A nominal-only check would pass.
    expect(findings(room([], true, 13.5), "riser").some(f => f.rule === "clash-hard")).toBe(true);
    const offset = [{ id: "wrapped", x: 5 + 50 / FT }];
    expect(findings(room(offset), "wrapped").some(f => f.rule === "penetration")).toBe(true);
    expect(findings(room(offset, false, undefined, IN), "wrapped").some(f => f.rule === "clash-hard")).toBe(true);
    expect(clashes(insert(room(pipe, false, undefined, IN), 5 * FT)).some(f => f.rule === "clash-hard")).toBe(true);
    expect(findings(room([], true, 32, IN), "riser").some(f => f.rule === "clash-hard")).toBe(true);
    expect(findings(room([], true, 50, IN), "riser").some(f => f.rule === "clash-hard")).toBe(false);
  });

  it("clears the service and open wall when mounted on its side and rotated", () => {
    expect(clashes(insert(room([{ id: "through", x: 5 }]), 5 * FT))).toEqual([]);
  });
  it("keeps actual shell contact with a pipe, a wall jamb or a door hard", () => {
    for (const model of [
      insert(room([{ id: "clip", x: 5 + 21 / FT }]), 5 * FT),
      insert(room([]), 5 * FT + 41),
      insert(room([]), 20 * FT),
    ]) expect(clashes(model).some((f) => f.rule === "clash-hard")).toBe(true);
  });
  it("keeps the normal clearance for an unrelated run beside the shell", () => {
    expect(clashes(insert(room([{ id: "near", x: 5 + 65 / FT }]), 5 * FT)).some((f) => f.rule === "clash-soft")).toBe(true);
  });
  it("fits a cut slab around a riser and detects a clipped rim", () => {
    expect(clashes(insert(room([], true, 50), 25 * FT, true))).toEqual([]);
    expect(clashes(insert(room([], true, 37), 25 * FT, true)).some((f) => f.rule === "clash-hard")).toBe(true);
  });
});
