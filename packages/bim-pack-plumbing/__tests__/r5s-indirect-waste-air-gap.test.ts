/**
 * @jest-environment node
 *
 * Indirect waste into a floor sink is checked for an air gap (IPC 802.2;
 * NEXT-BATCH 5b-1 proof). An ice machine's indirect waste line that ends open
 * above the floor sink passes; one joined straight to the floor sink's inlet,
 * or to a sanitary pipe, is an error that says what to do.
 *
 * Fails on the old code: indirect waste was not a system kind and no rule
 * looked at one.
 */
import { asElementId, withUpgradePolicy, type BimElement, type ModelState, type PartTypeDefinition, type RunSegment, type SystemKind } from "@permitzip/bim-kernel";
import { activeLintRules, DEFAULT_LINT_CONFIG, LintEngine, type Finding } from "@permitzip/bim-lint";
import { measure } from "@permitzip/bim-units";
import { WHOLE_MODEL_READ_SCOPE } from "@permitzip/bim-kernel/packs";
import { reviewIndirectWaste } from "../src/drainage/discharge-review";
import { drainageRules } from "../src/lint/drainage";
import { DrainageBuilding, FT } from "../../bim-kernel/__tests__/drainage-fixtures";

const SERVICES = "services:registry";

const pipe = (id: string, kind: SystemKind, flowDirection: "in" | "out") => ({ id, label: id === "iw" ? "Indirect waste" : "Waste", domain: "pipe" as const, systemKind: kind, position: [0, 0, 0] as [number, number, number], direction: [0, 0, -1] as [number, number, number], shape: "round" as const, diameter: 38.1, flowDirection });

function fixture(familyName: string, connectors: PartTypeDefinition["connectors"]): PartTypeDefinition {
  return { familyName, typeName: "Test", category: "plumbing_fixture", typeParams: [], typeValues: {}, instanceParams: [], tagFields: [], geometry: [{ kind: "box", center: [0, 0, 300], size: [600, 600, 600] }], symbol: [{ kind: "rect", center: [0, 0], size: [600, 600] }], connectors, source: { kind: "builtin", libraryVersion: "test" } };
}

const ICE_MAKER = fixture("Ice maker", [pipe("iw", "indirect_waste", "out")]);
const FLOOR_SINK = fixture("Floor sink", [pipe("iw", "indirect_waste", "in"), pipe("w", "sanitary", "out")]);

function kitchen(): DrainageBuilding {
  const b = new DrainageBuilding();
  withUpgradePolicy((f) => f === SERVICES, () => {
    b.ok({ type: "place_part", partId: "im-1", typeId: "type-im", partType: ICE_MAKER, levelId: "lvl-1", position: { x: 0, y: 0 }, mark: "IM-1" });
    b.ok({ type: "place_part", partId: "fs-1", typeId: "type-fs", partType: FLOOR_SINK, levelId: "lvl-1", position: { x: 6 * FT, y: 0 }, mark: "FS-1" });
  });
  return b;
}

function withLine(b: DrainageBuilding, end: RunSegment["links"]["end"], extra: Record<string, BimElement> = {}): ModelState {
  const sys: BimElement = { kind: "mep_system", id: asElementId("sys-iw"), version: 1, authoredRev: {}, name: "Indirect waste 1", systemKind: "indirect_waste", domain: "pipe" };
  const seg: RunSegment = {
    kind: "run_segment",
    id: asElementId("iw-s1"),
    version: 1,
    authoredRev: {},
    domain: "pipe",
    systemId: asElementId("sys-iw"),
    levelId: asElementId("lvl-1"),
    start: { x: 0, y: 0, z: 0 },
    end: { x: 6 * FT, y: 0, z: 0 },
    size: { shape: "pipe", nominalMm: 38.1, material: "pvc", spec: "dwv_sch40" },
    links: { start: { elementId: asElementId("im-1"), port: "iw" }, ...(end ? { end } : {}) },
    branches: [],
    flow: 0,
  };
  return { ...b.head, elements: { ...b.head.elements, [sys.id]: sys, [seg.id]: seg, ...extra } };
}

function findings(model: ModelState, rules = drainageRules): Finding[] {
  const e = new LintEngine(rules);
  e.build(model, []);
  return e.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "issue" } }).filter((f) => f.rule === "indirect-waste-no-air-gap");
}

describe("indirect waste air gap (IPC 802.2)", () => {
  it("ends open above the floor sink: no finding", () => {
    expect(findings(withLine(kitchen(), undefined))).toEqual([]);
  });

  it("joined straight to the floor sink's inlet: an error naming the sink and what to do", () => {
    const f = findings(withLine(kitchen(), { elementId: asElementId("fs-1"), port: "iw" }));
    expect(f).toHaveLength(1);
    expect(f[0]?.severity).toBe("error");
    expect([...(f[0]?.elementIds ?? [])].sort()).toEqual(["fs-1", "iw-s1"]);
    expect(f[0]?.message).toBe("Indirect waste 1 is piped straight into FS-1's indirect waste connection: no air gap. Indirect waste needs an air gap or air break (IPC 802.2)");
    expect(f[0]?.fix?.tool).toBe("bim_route_run");
  });

  it("joined to a sanitary pipe: the same error", () => {
    const san: BimElement = { kind: "mep_system", id: asElementId("sys-san"), version: 1, authoredRev: {}, name: "Sanitary 1", systemKind: "sanitary", domain: "pipe" };
    const sanSeg: RunSegment = { kind: "run_segment", id: asElementId("san-s1"), version: 1, authoredRev: {}, domain: "pipe", systemId: asElementId("sys-san"), levelId: asElementId("lvl-1"), start: { x: 6 * FT, y: 0, z: 0 }, end: { x: 12 * FT, y: 0, z: 0 }, size: { shape: "pipe", nominalMm: 50.8, material: "pvc" }, links: {}, branches: [], flow: 0 };
    const f = findings(withLine(kitchen(), { elementId: asElementId("san-s1"), port: "start" }, { [san.id]: san, [sanSeg.id]: sanSeg }));
    expect(f.map((x) => x.message)).toEqual(["Indirect waste 1 is piped straight into a drain pipe: no air gap. Indirect waste needs an air gap or air break (IPC 802.2)"]);
  });

  it("the ice machine's own discharge is where the line starts, not a missing air gap; and the rule is in the engine's list", () => {
    expect(findings(withLine(kitchen(), undefined)).some((f) => f.elementIds.includes("im-1"))).toBe(false);
    expect(activeLintRules().map((r) => r.id)).toContain("indirect-waste-no-air-gap");
  });
});

describe("selected discharge projection", () => {
  const mm = (n: number) => measure("length", n, "mm");
  const spec = { segment: "iw-s1", end: "end", receptor: "fs-1",
    opening: { width: mm(500), depth: mm(200), rimOffset: mm(600) },
    minimumGap: mm(75), maximumGap: mm(150) };
  const review = (model: ModelState, patch: object = {}) => reviewIndirectWaste(model, { ...spec, ...patch }, WHOLE_MODEL_READ_SCOPE);
  // A 1½ in PVC pipe drops to 700 mm above Level 1. The floor sink rim is
  // 600 mm above its insertion point. Move the pipe independently of the sink.
  function drop(x = 0, z = 700, turn = 0, floor = "lvl-1"): ModelState {
    const m = withLine(kitchen(), undefined);
    const line = m.elements["iw-s1"], fs = m.elements["fs-1"];
    if (line?.kind !== "run_segment" || fs?.kind !== "part") throw new Error("Missing kitchen fixture");
    const at = { x: 6 * FT + x, y: 0 };
    return { ...m, elements: { ...m.elements,
      [line.id]: { ...line, links: {}, start: { ...at, z: 1200 }, end: { ...at, z } },
      [fs.id]: { ...fs, rotationDeg: turn, levelId: asElementId(floor) },
    } };
  }

  function onSystem(model: ModelState, systemKind: SystemKind): ModelState {
    const system = model.elements["sys-iw"];
    if (system?.kind !== "mep_system") throw new Error("Missing system");
    return { ...model, elements: { ...model.elements, [system.id]: { ...system, systemKind } } };
  }

  it("measures a condensate discharge without extending indirect waste lint to other services", () => {
    const m = onSystem(drop(), "condensate");
    expect(review(m)).toMatchObject({ status: "measured", gap: mm(100), reasons: [],
      edgeMargin: { value: expect.closeTo(0.07587, 9) } });
    expect(review(onSystem(drop(300), "condensate"))).toMatchObject({ status: "review", reasons: ["outside_opening"] });
    expect(review(m, { opening: undefined })).toMatchObject({ status: "unverified" });
    expect(review(m, { receptor: undefined })).toMatchObject({ status: "unverified" });
    const joined = onSystem(withLine(kitchen(), { elementId: asElementId("fs-1"), port: "iw" }), "condensate");
    expect(review(joined)).toMatchObject({ refused: expect.stringContaining("open end") });
    expect(findings(joined)).toEqual([]);
    expect(review(onSystem(drop(), "sanitary"))).toHaveProperty("refused");
    const partial = { ...m.elements };
    delete partial["sys-iw"];
    expect(review({ ...m, elements: partial })).toHaveProperty("refused");
  });

  it("does not mistake another condensate source for a receptor", () => {
    const m = onSystem(drop(), "condensate");
    const type = m.elements["type-fs"];
    if (type?.kind !== "part_type") throw new Error("Missing floor sink type");
    const definition = fixture("Fan coil", [pipe("cd", "condensate", "out")]);
    expect(review({ ...m, elements: { ...m.elements, [type.id]: { ...type, definition } } }))
      .toMatchObject({ status: "unverified", reason: expect.stringContaining("drain outlet") });
  });

  it("reports only the vertical gap when a condensate pipe has no listed outside diameter", () => {
    const m = onSystem(drop(0, 203.2), "condensate");
    const run = m.elements["iw-s1"];
    if (run?.kind !== "run_segment" || run.size.shape !== "pipe") throw new Error("Missing pipe");
    const size = { ...run.size, nominalMm: 25.4 };
    const check = (x: number, z: number) => review({ ...m, elements: {
      ...m.elements, [run.id]: { ...run, size, start: { ...run.start, x, z } },
    } }, { opening: { ...spec.opening, rimOffset: mm(50.8) } });
    const downward = check(run.start.x, 1200);
    expect(downward).toMatchObject({ status: "unverified", gap: { kind: "length", value: expect.closeTo(0.1524, 9) } });
    expect(downward).not.toHaveProperty("edgeMargin");
    expect(check(run.start.x + 1, 1200)).not.toHaveProperty("gap");
    expect(check(run.start.x, 0)).not.toHaveProperty("gap");
  });

  it.each(["indirect_waste", "condensate"] as const)("projects a supplied bare OD on an unlisted %s outlet for this read only", (kind) => {
    const m = onSystem(drop(0, 203.2), kind);
    const run = m.elements["iw-s1"];
    if (run?.kind !== "run_segment" || run.size.shape !== "pipe") throw new Error("Missing pipe");
    const size = { ...run.size, nominalMm: 25.4 };
    const model = { ...m, elements: { ...m.elements, [run.id]: { ...run, size } } };
    const opening = { width: mm(152.4), depth: mm(152.4), rimOffset: mm(50.8) };
    const outsideDiameter = mm(33.401);
    // The nearest edge is 76.2 - 33.401/2 = 59.4995 mm, independent of nominal size.
    expect(review(model, { opening, outsideDiameter, maximumGap: mm(160) })).toMatchObject({
      status: "measured", reasons: [], diameterSource: "supplied", outsideDiameter,
      gap: { value: expect.closeTo(0.1524, 9) }, edgeMargin: { value: expect.closeTo(0.0594995, 9) },
    });
    expect(review(model, { opening: { ...opening, width: mm(32) }, outsideDiameter }))
      .toMatchObject({ status: "review", reasons: ["outside_opening", "above_maximum"] });
    expect(review(model, { opening })).toMatchObject({ status: "unverified" });
    expect(review(model, { opening, outsideDiameter, receptor: undefined })).toMatchObject({ status: "unverified" });
    for (const invalid of [0, mm(0), mm(-2), { kind: "length", value: Infinity }, measure("area", 1, "m2")]) {
      expect(review(model, { opening, outsideDiameter: invalid })).toHaveProperty("refused");
    }
  });

  it("does not let a supplied OD shrink a listed product to fit the opening", () => {
    const m = drop(90, 700, 90);
    expect(review(m)).toMatchObject({ diameterSource: "catalog", outsideDiameter: mm(48.26), reasons: ["outside_opening"] });
    expect(review(m, { outsideDiameter: mm(10) })).toMatchObject({ refused: expect.stringContaining("listed") });
  });

  it("separates an offset outlet from a missing selection and never suppresses a solid joint", () => {
    const m = drop(300);
    expect(findings(m)).toEqual([]);
    expect(review(m)).toMatchObject({ status: "review", reasons: ["outside_opening"], offsetX: { kind: "length", value: expect.closeTo(0.3, 9) } });
    expect(review(m, { receptor: "missing" })).toMatchObject({ status: "unverified" });
    expect(review(m, { receptor: undefined })).toMatchObject({ status: "unverified" });
    expect(review(m, { opening: undefined })).toMatchObject({ status: "unverified" });
    const joined = withLine(kitchen(), { elementId: asElementId("fs-1"), port: "iw" });
    expect(review(joined)).toMatchObject({ refused: expect.stringContaining("open end") });
    expect(findings(joined)).toHaveLength(1);
  });

  it("uses the outer edge, local axes, relative rim and absolute elevations", () => {
    // The listed 48.26 mm OD leaves 100 − 24.13 mm to the nearest edge.
    expect(review(drop(90))).toMatchObject({ status: "measured", gap: mm(100), reasons: [],
      edgeMargin: { value: expect.closeTo(0.07587, 9) } });
    // Local depth now runs along world X. Centre is inside by 10 mm but OD extends beyond.
    expect(review(drop(90, 700, 90))).toMatchObject({ status: "review", reasons: ["outside_opening"] });
    expect(review(drop(0, 700, 0, "lvl-b"))).toMatchObject({ reasons: ["above_maximum"] });
    expect(review(drop(0, 600))).toMatchObject({ reasons: ["at_or_below_rim", "below_minimum"] });
    expect(review(drop(0, 675))).toMatchObject({ status: "measured" });
    expect(review(drop(0, 750))).toMatchObject({ status: "measured" });
    expect(review(drop(0, 751))).toMatchObject({ reasons: ["above_maximum"] });
    expect(review(withLine(kitchen(), undefined))).toMatchObject({ reasons: expect.arrayContaining(["verify_direction"]) });
  });

  it("does not report nominal size as a measured outside diameter when the product row is missing", () => {
    const m = drop();
    const run = m.elements["iw-s1"];
    if (run?.kind !== "run_segment" || run.size.shape !== "pipe") throw new Error("Missing pipe");
    const unlisted = { ...run, size: { ...run.size, nominalMm: 25.4 } };
    const result = review({ ...m, elements: { ...m.elements, [run.id]: unlisted } });
    expect(result).toMatchObject({ status: "unverified", reason: expect.stringContaining("outside diameter") });
    expect(result).not.toHaveProperty("edgeMargin");
  });

  it("refuses incomplete open-end evidence and ambiguous dimensions", () => {
    const m = drop();
    expect(reviewIndirectWaste(m, spec, { holdsAll: () => false })).toMatchObject({ refused: expect.stringContaining("load_point") });
    expect(review(m, { minimumGap: 2 })).toHaveProperty("refused");
    expect(review(m, { maximumGap: mm(5) })).toHaveProperty("refused");
    expect(review(m, { minimumGap: measure("area", 2, "m2") })).toHaveProperty("refused");
    expect(review(m, { opening: { ...spec.opening, width: mm(0) } })).toHaveProperty("refused");
    expect(review(m, { segment: "fs-1" })).toHaveProperty("refused");
  });
});
