/** @jest-environment node */
import { buildViewScene, commandSchema, measureElement, readSlabEdgeThickenings, SLABS_EDGE_THICKENING_FEATURE, type ModelState, type Primitive, type Slab } from "../src";
import { readCoreElement } from "../src/elements/read";
import { extractExportScene } from "../src/formats";
import { viewSolid3d } from "../src/drawing/solids";
import { slabEdgeBodies } from "../src/drawing/layer-bodies";
import { Log, element, twoLevels } from "./a13a-fixtures";

/** A 6 x 4 m slab, 200 mm thick, drawn counter-clockwise; edge 0 is its south edge, 1 east, 2 north, 3 west. */
const RECT = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }];
/** An L: its inner (reflex) corner is (2000, 2000), between edges 2 and 3. */
const L = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 2000 }, { x: 2000, y: 2000 }, { x: 2000, y: 6000 }, { x: 0, y: 6000 }];

function slabLog(outline: readonly { x: number; y: number }[] = RECT, id = "slab-1"): Log {
  const m = twoLevels();
  m.ok({ type: "create_element", kind: "slab", elementId: id, levelId: "L1", placement: { kind: "area", outline: [...outline] }, size: { thicknessMm: 200 } });
  return m;
}

const slabOf = (m: Log, id = "slab-1"): Slab => {
  const el = element(m.head, id);
  if (el.kind !== "slab") throw new Error("expected a slab");
  return el;
};

const thicken = (edge: number, extra: Record<string, unknown> = {}, id = "t1", slabId = "slab-1") => ({
  type: "set_slab_edge_thickening",
  slabId,
  thickeningId: id,
  thickening: { edge, widthMm: 300, depthMm: 400, ...extra },
});

const measures = (m: Log, id = "slab-1") => {
  const measured = measureElement(m.head.elements, element(m.head, id));
  if (!measured) throw new Error("slab not measured");
  return measured.values;
};

const M3 = 1e9;

describe("slab edge thickenings: quantities", () => {
  it("measures a slab with none exactly as before (no new keys, no new field on the record)", () => {
    const m = slabLog();
    expect(measures(m)).toEqual({ "qto.area": 24, "qto.area_surface": 24, "qto.count": 1, "qto.volume": 4.8 });
    expect(slabOf(m)).not.toHaveProperty("edgeThickenings");
    m.ok({ type: "set_element_thickness", elementIds: ["slab-1"], thicknessMm: 250 });
    expect(slabOf(m)).not.toHaveProperty("edgeThickenings");
  });

  it("adds a rectangular edge below the slab without counting the overlap twice, and reports it separately", () => {
    const m = slabLog();
    m.ok(thicken(0));
    const q = measures(m);
    // 6000 long x 300 wide x 400 deep, hanging under the underside.
    const band = (6000 * 300 * 400) / M3;
    expect(q["qto.volume_edge_thickening"]).toBeCloseTo(band, 9);
    expect(q["qto.volume"]).toBeCloseTo(4.8 + band, 9);
    // The slab's own volume is plan area x thickness, untouched.
    expect(q["qto.volume"]! - q["qto.volume_edge_thickening"]!).toBeCloseTo(24 * 0.2, 9);
    expect(q["qto.area"]).toBe(24);
    expect(q).not.toHaveProperty("qto.edge_thickening_unbound");
  });

  it("measures a tapered edge by its trapezoid, exactly", () => {
    const m = slabLog();
    m.ok(thicken(0, { profile: "tapered", bottomWidthMm: 100 }));
    expect(measures(m)["qto.volume_edge_thickening"]).toBeCloseTo((6000 * ((300 + 100) / 2) * 400) / M3, 9);
  });

  it("mitres a convex corner of a two-edge run: the corner square is counted once", () => {
    const m = slabLog();
    m.ok(thicken(0, { edgeCount: 2 }));
    const area = 300 * (6000 + 4000) - 300 * 300;
    expect(measures(m)["qto.volume_edge_thickening"]).toBeCloseTo((area * 400) / M3, 9);
  });

  it("mitres a reflex corner of an L-shaped slab: the band wraps the notch", () => {
    const m = slabLog(L);
    // Edges 2 and 3 meet at the inner corner (2000, 2000), each 4000 long beyond it.
    m.ok(thicken(2, { edgeCount: 2 }));
    const area = 300 * (4000 + 4000) + 300 * 300;
    expect(measures(m)["qto.volume_edge_thickening"]).toBeCloseTo((area * 400) / M3, 9);
    // The convex corner at the far end too: edges 3, 4 run up the notch and across the top.
    m.ok(thicken(4, { edgeCount: 1 }, "t2"));
    const read = readSlabEdgeThickenings(slabOf(m, "slab-1"));
    expect(read.dormant).toEqual([]);
    expect(read.resolved).toHaveLength(2);
  });

  it("meets a neighbouring edge with a different width on the corner's mitre, with no overlap", () => {
    const m = slabLog();
    m.ok(thicken(0, {}, "south"));
    m.ok(thicken(1, { widthMm: 200 }, "east"));
    const read = readSlabEdgeThickenings(slabOf(m));
    expect(read.dormant).toEqual([]);
    // South: 6000 x 300 less the mitred-off triangle at the east end; east: 4000 x 200 less its triangle at the south end.
    const south = 300 * 6000 - (300 * 300) / 2 - 0; // the east end of the south band ends on the 45 degree mitre
    const east = 200 * 4000 - (200 * 200) / 2;
    expect(read.volumeM3).toBeCloseTo(((south * 400) + (east * 400)) / M3, 3);
  });

  it("is the same whichever way the outline winds", () => {
    const m = slabLog([...RECT].reverse());
    // Reversed outline: stored edge 0 runs (0,4000) -> (6000,4000)? no: [(0,4000),(6000,4000),(6000,0),(0,0)]: edge 0 is the north edge.
    m.ok(thicken(0, { edgeCount: 2 }));
    const area = 300 * (6000 + 4000) - 300 * 300;
    expect(measures(m)["qto.volume_edge_thickening"]).toBeCloseTo((area * 400) / M3, 9);
    const bodies = slabEdgeBodies(slabOf(m), 0);
    expect(bodies[0]!.segments).toHaveLength(2);
  });
});

describe("slab edge thickenings: validation", () => {
  it.each([
    ["width 0", { widthMm: 0 }, /more than 0/],
    ["negative width", { widthMm: -50 }, /more than 0/],
    ["depth 0", { depthMm: 0 }, /more than 0/],
    ["negative depth", { depthMm: -1 }, /more than 0/],
    ["not a number", { widthMm: Number.NaN }, /.+/],
    ["wider than the limit", { widthMm: 5001 }, /at most 16'/],
    ["deeper than the limit", { depthMm: 5001 }, /at most 16'/],
    ["tapered without a bottom width", { profile: "tapered" }, /needs a bottom width/],
    ["tapered wider at the bottom", { profile: "tapered", bottomWidthMm: 300 }, /less than its width/],
    ["tapered with a zero bottom", { profile: "tapered", bottomWidthMm: 0 }, /more than 0/],
    ["rectangular with a bottom width", { bottomWidthMm: 100 }, /Only a tapered/],
  ])("refuses %s and writes nothing", (_name, extra, message) => {
    const m = slabLog();
    const before = m.head;
    expect(m.refused(thicken(0, extra))).toMatch(message);
    expect(m.head).toBe(before);
  });

  it("refuses an edge that isn't in the outline, a whole-perimeter run, a new thickening with no edge, and a removal of none", () => {
    const m = slabLog();
    expect(m.refused(thicken(4))).toMatch(/edge 4 isn't in this slab/);
    expect(m.refused(thicken(0, { edgeCount: 4 }))).toMatch(/at most 3/);
    expect(m.refused({ ...thicken(0), thickening: { widthMm: 300, depthMm: 400 } })).toMatch(/say which edge/);
    expect(m.refused({ type: "set_slab_edge_thickening", slabId: "slab-1", thickeningId: "nope", thickening: null })).toMatch(/no edge thickening nope/);
    expect(m.refused(thicken(0, {}, "bad id!"))).toMatch(/thickening id/);
    expect(m.refused({ ...thicken(0), slabId: "L1" })).toMatch(/expected slab/);
  });

  it("refuses a band wider than the slab can hold, and one that reaches into a hole", () => {
    const narrow = slabLog([{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 400 }, { x: 0, y: 400 }]);
    expect(narrow.refused(thicken(0, { widthMm: 500 }))).toMatch(/past the slab's other edges|outside the slab/);
    narrow.ok(thicken(0, { widthMm: 150 }));
    // The opposite long edge would meet the first: 150 + 300 > 400.
    expect(narrow.refused(thicken(2, { widthMm: 300 }, "north"))).toMatch(/overlap the thickening t1/);
    narrow.ok(thicken(2, { widthMm: 250 }, "north"));
    expect(readSlabEdgeThickenings(slabOf(narrow)).dormant).toEqual([]);

    const holed = slabLog();
    holed.ok({ type: "set_element_placement", elementId: "slab-1", placement: { kind: "area", levelId: "L1", outline: RECT, offsetMm: 0, vertical: "top", holes: [[{ x: 1000, y: 100 }, { x: 2000, y: 100 }, { x: 2000, y: 800 }, { x: 1000, y: 800 }]] } });
    expect(holed.refused(thicken(0, { widthMm: 500 }))).toMatch(/hole/);
    holed.ok(thicken(0, { widthMm: 80 }));
  });

  it("refuses a self-intersecting offset: a run whose middle edge is shorter than the band allows", () => {
    // 6000 x 400: running along the south, east and north edges with 300 wide leaves the east edge (400 long) with no inner side.
    const m = slabLog([{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 400 }, { x: 0, y: 400 }]);
    const message = m.refused(thicken(0, { edgeCount: 3, widthMm: 250 }));
    expect(message).toMatch(/too wide for edge 2/);
    expect(message).toMatch(/at most 0'[- ]*7 13\/16/);
    m.ok({ type: "set_model_unit_system", expected: "imperial", unitSystem: "metric" });
    expect(m.refused(thicken(0, { edgeCount: 3, widthMm: 250 }))).toContain("at most 199 mm");
    expect(m.refused(thicken(0, { widthMm: 5001 }))).toMatch(/at most 5\s000 mm/);
    m.ok(thicken(0, { edgeCount: 3, widthMm: 150 }));
  });

  it("refuses overlapping or repeated edges and keeps the first thickening whole", () => {
    const m = slabLog();
    m.ok(thicken(0, { edgeCount: 2 }));
    expect(m.refused(thicken(1, {}, "t2"))).toMatch(/already has the thickening t1/);
    expect(readSlabEdgeThickenings(slabOf(m)).resolved).toHaveLength(1);
  });

  it("refuses a change that would switch another thickening off", () => {
    const m = slabLog();
    m.ok(thicken(0, { widthMm: 100 }, "south"));
    m.ok(thicken(2, { widthMm: 100 }, "north"));
    // 100 + 100 fits 4000; widening north to 3950 overlaps south's band: the new one is refused, south stays.
    expect(m.refused(thicken(2, { widthMm: 3950 }, "north"))).toMatch(/north/);
    expect(readSlabEdgeThickenings(slabOf(m)).resolved).toHaveLength(2);
  });

  it("refuses a peer that cannot store the field", () => {
    const m = slabLog();
    expect(m.refused(thicken(0), (feature) => feature !== SLABS_EDGE_THICKENING_FEATURE)).toMatch(/does not support turned-down slab edges/);
    expect(slabOf(m)).not.toHaveProperty("edgeThickenings");
  });
});

describe("slab edge thickenings: edits, undo and the outline", () => {
  const place = (outline: readonly { x: number; y: number }[]) => ({
    type: "set_element_placement",
    elementId: "slab-1",
    placement: { kind: "area", levelId: "L1", outline: [...outline], offsetMm: 0, vertical: "top" },
  });

  it("changes, removes and restores through undo and redo", () => {
    const m = slabLog();
    const added = m.ok(thicken(0));
    const changed = m.ok(thicken(0, { widthMm: 500, edge: undefined }, "t1"));
    expect(slabOf(m).edgeThickenings).toHaveLength(1);
    expect(slabOf(m).edgeThickenings![0]).toMatchObject({ widthMm: 500, depthMm: 400, profile: "rectangular" });
    m.ok({ type: "set_slab_edge_thickening", slabId: "slab-1", thickeningId: "t1", thickening: null });
    expect(slabOf(m)).not.toHaveProperty("edgeThickenings");
    const removed = m.log[m.log.length - 1]!;
    m.ok({ type: "undo", revision: removed.revision });
    expect(slabOf(m).edgeThickenings![0]).toMatchObject({ widthMm: 500 });
    // The first addition undoes to a slab with no field at all.
    const fresh = slabLog();
    const first = fresh.ok(thicken(0));
    fresh.ok({ type: "undo", revision: first.revision });
    expect(slabOf(fresh)).not.toHaveProperty("edgeThickenings");
    expect(added.revision).toBeLessThan(changed.revision);
  });

  it("follows the outline: a stretched slab and a moved vertex keep the edge, its volume following the length", () => {
    const m = slabLog();
    m.ok(thicken(0));
    m.ok(place([{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 4000 }, { x: 0, y: 4000 }]));
    const run = slabOf(m).edgeThickenings![0]!.run;
    expect(run).toMatchObject({ from: { x: 0, y: 0 }, to: { x: 8000, y: 0 } });
    expect(measures(m)["qto.volume_edge_thickening"]).toBeCloseTo((8000 * 300 * 400) / M3, 9);
    // A whole-slab move: no end point is where it was, but the edge is the same edge.
    m.ok(place([{ x: 1000, y: 500 }, { x: 9000, y: 500 }, { x: 9000, y: 4500 }, { x: 1000, y: 4500 }]));
    expect(slabOf(m).edgeThickenings![0]!.run).toMatchObject({ from: { x: 1000, y: 500 }, to: { x: 9000, y: 500 } });
    expect(measures(m)["qto.volume_edge_thickening"]).toBeCloseTo((8000 * 300 * 400) / M3, 9);
  });

  it("takes a vertex added along the edge into the run, and drops one removed from inside it", () => {
    const m = slabLog();
    m.ok(thicken(0));
    m.ok(place([{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }]));
    expect(readSlabEdgeThickenings(slabOf(m)).resolved[0]!.edges).toHaveLength(2);
    expect(measures(m)["qto.volume_edge_thickening"]).toBeCloseTo((6000 * 300 * 400) / M3, 9);
    m.ok(place(RECT));
    expect(readSlabEdgeThickenings(slabOf(m)).resolved[0]!.edges).toHaveLength(1);
  });

  it("goes dormant when its edge disappears, measures nothing, says so, and comes back with the edge", () => {
    const m = slabLog();
    m.ok(thicken(0));
    const keptRun = slabOf(m).edgeThickenings![0]!.run;
    // The south edge is cut away: the slab becomes a triangle from the west and north edges.
    m.ok(place([{ x: 0, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }]));
    const read = readSlabEdgeThickenings(slabOf(m));
    expect(read.resolved).toEqual([]);
    expect(read.dormant).toMatchObject([{ state: "unresolved", reason: expect.stringMatching(/no longer in the slab's outline/) }]);
    const q = measures(m);
    expect(q).not.toHaveProperty("qto.volume_edge_thickening");
    expect(q["qto.edge_thickening_unbound"]).toBe(1);
    expect(q["qto.volume"]).toBeCloseTo(6000 * 4000 * 0.5 * 0.2 / 1e6, 9);
    expect(slabEdgeBodies(slabOf(m), 0)).toEqual([]);
    // It is still stored, untouched, and returns when the edge does.
    expect(slabOf(m).edgeThickenings![0]!.run).toEqual(keptRun);
    m.ok(place(RECT));
    expect(readSlabEdgeThickenings(slabOf(m)).resolved).toHaveLength(1);
    expect(measures(m)["qto.volume_edge_thickening"]).toBeCloseTo((6000 * 300 * 400) / M3, 9);
  });

  it("goes dormant, not wrong, when the slab shrinks until the band no longer fits", () => {
    const m = slabLog();
    m.ok(thicken(0, { widthMm: 1500 }));
    m.ok(place([{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 1000 }, { x: 0, y: 1000 }]));
    const read = readSlabEdgeThickenings(slabOf(m));
    expect(read.dormant).toMatchObject([{ state: "invalid" }]);
    expect(measures(m)["qto.edge_thickening_unbound"]).toBe(1);
  });

  it("reads the same edge by its place when a peer wrote the outline without rebinding", () => {
    const m = slabLog();
    m.ok(thicken(0));
    const stored = slabOf(m);
    const moved: Slab = { ...stored, outline: stored.outline.map((p) => ({ x: p.x + 70, y: p.y + 30 })) };
    const read = readSlabEdgeThickenings(moved);
    expect(read.resolved).toHaveLength(1);
    expect(read.resolved[0]!.rebound).toBe("ordinal");
  });
});

describe("slab edge thickenings: storage", () => {
  it("round-trips through JSON and the reader, and keeps a future profile and fields it does not know", () => {
    const m = slabLog();
    m.ok(thicken(0, { profile: "tapered", bottomWidthMm: 120 }));
    const saved = JSON.parse(JSON.stringify(slabOf(m)));
    expect(readCoreElement(saved)).toEqual({ ok: true, element: saved });
    expect(saved.edgeThickenings[0]).toMatchObject({ id: "t1", profile: "tapered", widthMm: 300, bottomWidthMm: 120, depthMm: 400 });
    const future = { ...saved, edgeThickenings: [{ ...saved.edgeThickenings[0], profile: "stepped", steps: 2 }] };
    expect(readCoreElement(future)).toEqual({ ok: true, element: future });
    const slab = future as Slab;
    const read = readSlabEdgeThickenings(slab);
    expect(read.resolved).toEqual([]);
    expect(read.dormant).toMatchObject([{ state: "invalid", reason: expect.stringMatching(/stepped/) }]);
    expect(readCoreElement({ ...saved, edgeThickenings: [{ id: 1 }] }).ok).toBe(false);
  });

  it("parses the command strictly", () => {
    expect(commandSchema.safeParse(thicken(0)).success).toBe(true);
    expect(commandSchema.safeParse({ ...thicken(0), extra: 1 }).success).toBe(false);
    expect(commandSchema.safeParse({ ...thicken(0), thickening: { widthMm: 1, depthMm: 1, bogus: true } }).success).toBe(false);
  });

  it("leaves a model with none byte-for-byte as it was", () => {
    const m = slabLog();
    const before = JSON.stringify(m.head.elements);
    // Reading and measuring change nothing and add nothing.
    readSlabEdgeThickenings(slabOf(m));
    measures(m);
    expect(JSON.stringify(m.head.elements)).toBe(before);
  });
});

describe("slab edge thickenings: bodies, plan, section and 3D", () => {
  function drawn(): { m: Log; flat: ModelState } {
    const m = slabLog();
    const flat = m.head;
    m.ok(thicken(0, { profile: "tapered", bottomWidthMm: 100 }));
    return { m, flat };
  }

  it("hangs below the underside and never inside the slab", () => {
    const { m } = drawn();
    const slab = slabOf(m);
    const [body] = slabEdgeBodies(slab, 0);
    // The slab's top is at its level (0); its underside is 200 below; the band runs from there down 400.
    expect(body!.underZ).toBe(-200);
    expect(body!.bottomZ).toBe(-600);
    expect(body!.segments[0]!.innerBotA.y).toBeCloseTo(100);
    expect(body!.segments[0]!.innerTopA.y).toBeCloseTo(300);
  });

  it("is in the 3D view solid and the mesh export, below the slab", () => {
    const { m } = drawn();
    const solid = viewSolid3d(m.head, slabOf(m), 0)!;
    const zs = solid.pieces.flatMap((p) => [...p.r0, ...p.r1].map((q) => q.z));
    expect(Math.min(...zs, ...(solid.mesh ? [...solid.mesh.positions].filter((_, i) => i % 3 === 2) : []))).toBe(-600);
    const flat = viewSolid3d(slabLog().head, slabOf(slabLog()), 0)!;
    const flatZ = [...flat.pieces.flatMap((p) => [...p.r0, ...p.r1].map((q) => q.z))];
    expect(Math.min(...flatZ)).toBe(-200);
    const lowest = (log: Log) => Math.min(...extractExportScene(log.head, { kind: "model" }).nodes.flatMap((n) => [...n.positions].filter((_, i) => i % 3 === 2)));
    expect(lowest(m)).toBeCloseTo(-600);
    expect(lowest(slabLog())).toBeCloseTo(-200);
  });

  const texts = (prims: readonly Primitive[]) => prims.length;
  const dashedLines = (prims: readonly Primitive[]) => prims.filter((p) => p.kind === "line" && p.dash !== undefined);

  it("plan draws its inner side and ends dashed, and nothing for a slab without", () => {
    const crop = { min: { x: -1000, y: -1000 }, max: { x: 7000, y: 5000 } };
    const { m, flat } = drawn();
    const withView = (log: Log) => {
      log.ok({ type: "create_view", viewId: "plan-1", name: "Plan", viewType: "floor_plan", props: { level: "Level 1", scale: 50 }, crop });
      return buildViewScene(log.head, "plan-1").scene.primitives;
    };
    const after = withView(m);
    const before = withView(new Log(flat));
    // The tapered band adds its top inner side, bottom inner side and two ends, each one dashed line.
    expect(dashedLines(after).length - dashedLines(before).length).toBe(4);
    expect(texts(after)).toBeGreaterThan(texts(before));
  });

  it("section cuts the band below the slab: the poche reaches the band's bottom", () => {
    const { m, flat } = drawn();
    const props = { scale: 50, section: { start: { x: 3000, y: -1500 }, end: { x: 3000, y: 2500 }, depthMm: 1000, direction: 1 } };
    const crop = { min: { x: -500, y: -1500 }, max: { x: 5000, y: 600 } };
    const lowest = (log: Log) => {
      log.ok({ type: "create_view", viewId: "sec-1", name: "Section", viewType: "section", props, crop });
      const prims = buildViewScene(log.head, "sec-1").scene.primitives;
      const ys = prims.flatMap((p) => (p.kind === "line" ? [p.a.y, p.b.y] : p.kind === "fill" ? p.points.map((q) => q.y) : []));
      return { prims, ys };
    };
    const a = lowest(m);
    const b = lowest(new Log(flat));
    // Paper y grows downward: the band's bottom is the lowest drawn point, and it is lower than the slab's underside alone.
    expect(Math.max(...a.ys)).toBeGreaterThan(Math.max(...b.ys) + 0.5);
  });
});
