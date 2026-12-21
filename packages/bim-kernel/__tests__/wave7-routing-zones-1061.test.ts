/**
 * @jest-environment node
 *
 * Issue #1061 — Configurable spatial containment & routing-zone policy rules:
 * - Layered `addon -> firm -> project` resolution (`ROUTING_ZONE_DEFAULT_POINT`, `routingZoneRulesFor`)
 * - Spatial classification: `wall_cavity`, `ceiling_plenum`, `under_slab`, `shaft`, `service_space`, `exposed`
 * - `exemptSpacePatterns` (e.g. "Mechanical Room") and `disallowedWallTags` (CMU parallel embed vs perpendicular penetration, fire-rated without sleeve)
 * - Trade-neutral reuse across multiple domains (pipe, conduit, duct)
 * - Project rule persistence (`set_routing_zone_rules`), undo/redo round-trip, and `FINDING_SOURCE_POINT` / `FindingLedger` integration
 * - O(N) uniform 2D spatial grid scaling sanity check
 */
import { performance } from "node:perf_hooks";
import {
  DEFAULT_SETTINGS,
  ORGANIZATION_ROUTING_ZONES_ID,
  ROUTING_ZONE_DEFAULT_POINT,
  ROUTING_ZONE_FINDING_KIND,
  asElementId,
  asRevision,
  commandSchema,
  evaluateRoutingZones,
  executeCommand,
  organizationOf,
  planCommit,
  readRoutingZoneRule,
  routingZoneRulesFor,
  withUpgradePolicy,
  type Actor,
  type BimElement,
  type Ceiling,
  type Level,
  type MepSystem,
  type ModelState,
  type Room,
  type RoutingZoneRule,
  type RunSegment,
  type Space,
  type Wall,
} from "../src";
import { FindingLedger } from "../src/findings/api";
import { PackSet, PACK_CONTRACT_VERSION, contribute, definePack, unbindModelPacks, withPackSet } from "../src/packs";

const LEVEL_1 = asElementId("L1");
const SYS_DCW = asElementId("sys-dcw");
const SYS_EMT = asElementId("sys-emt");
const SYS_SA = asElementId("sys-sa");
const ACTOR: Actor = { id: "user-policy", name: "Policy Tester", kind: "human" };

function levelEl(id = LEVEL_1, name = "Level 1", elevationMm = 0): Level {
  return { id, version: 1, authoredRev: {}, kind: "level", name, elevationMm };
}

function systemEl(
  id: ReturnType<typeof asElementId>,
  name: string,
  systemKind: string,
  domain: MepSystem["domain"],
): MepSystem {
  return { id, version: 1, authoredRev: {}, kind: "mep_system", name, systemKind, domain };
}

function wallEl(
  id: string,
  start: { x: number; y: number },
  end: { x: number; y: number },
  opts: {
    wallType?: string;
    thickness?: number;
    height?: number;
    values?: Wall["values"];
  } = {},
): Wall {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "wall",
    start,
    end,
    thickness: opts.thickness ?? 150,
    height: opts.height ?? 3_200,
    wallType: opts.wallType ?? "Interior 2x4 Stud",
    ...(opts.values ? { values: opts.values } : {}),
  };
}

function spaceEl(
  id: string,
  number: string,
  name: string,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  opts: { ceilingHeightMm?: number; values?: Space["values"] } = {},
): Space {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "space",
    number,
    name,
    levelId: LEVEL_1,
    bounds: {
      kind: "outline",
      outline: [
        { x: minX, y: minY },
        { x: maxX, y: minY },
        { x: maxX, y: maxY },
        { x: minX, y: maxY },
      ],
    },
    origin: { kind: "drawn" },
    ...(opts.ceilingHeightMm !== undefined ? { ceilingHeightMm: opts.ceilingHeightMm } : {}),
    ...(opts.values ? { values: opts.values } : {}),
  };
}

function ceilingEl(
  id: string,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  heightMm: number,
  form: Ceiling["form"] = "flat",
): Ceiling {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "ceiling",
    levelId: LEVEL_1,
    outline: [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ],
    form,
    heightMm,
  };
}

function pipeSegmentEl(
  id: string,
  start: { x: number; y: number; z: number },
  end: { x: number; y: number; z: number },
  opts: { material?: "copper" | "pex" | "pvc"; values?: RunSegment["values"] } = {},
): RunSegment {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "run_segment",
    domain: "pipe",
    systemId: SYS_DCW,
    levelId: LEVEL_1,
    start,
    end,
    size: { shape: "pipe", nominalMm: 25.4, material: opts.material ?? "copper" },
    links: {},
    branches: [],
    flow: 0,
    ...(opts.values ? { values: opts.values } : {}),
  };
}

function conduitSegmentEl(
  id: string,
  start: { x: number; y: number; z: number },
  end: { x: number; y: number; z: number },
): RunSegment {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "run_segment",
    domain: "conduit",
    systemId: SYS_EMT,
    levelId: LEVEL_1,
    start,
    end,
    size: { shape: "conduit", tradeSizeMm: 19.05, conduitType: "emt" },
    links: {},
    branches: [],
    flow: 0,
  };
}

function ductSegmentEl(
  id: string,
  start: { x: number; y: number; z: number },
  end: { x: number; y: number; z: number },
): RunSegment {
  return {
    id: asElementId(id),
    version: 1,
    authoredRev: {},
    kind: "run_segment",
    domain: "duct",
    systemId: SYS_SA,
    levelId: LEVEL_1,
    start,
    end,
    size: { shape: "rect", width: 300, height: 200 },
    links: {},
    branches: [],
    flow: 0,
  };
}

function makeModel(modelId: string, list: readonly BimElement[]): ModelState {
  const elements: Record<string, BimElement> = {};
  for (const el of list) elements[el.id] = el;
  return {
    modelId,
    revision: asRevision(1),
    elements,
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

const CONCEAL_PIPE_RULE: RoutingZoneRule = {
  id: "project.conceal_pipes",
  label: "Conceal water piping in occupied spaces",
  severity: "warning",
  citation: { source: "Firm MEP Standard §4.2", note: "Keep domestic water concealed except in utility/service rooms" },
  appliesTo: { domains: ["pipe"] },
  allowedZones: ["wall_cavity", "ceiling_plenum"],
  disallowedWallTags: ["cmu", "concrete", "shear", "fire_rated_without_sleeve"],
  exemptSpacePatterns: ["mechanical", "utility", "riser", "shaft"],
};

describe("wave7 routing-zone policy rules (#1061)", () => {
  afterEach(() => {
    unbindModelPacks("rz-layered");
    unbindModelPacks("rz-findings");
  });

  describe("explicit two-wall service chases", () => {
    const pair = { wallIds: ["south", "north"] as const, maxGapMm: 150, clearanceMm: 5 };
    const rule: RoutingZoneRule = { ...CONCEAL_PIPE_RULE, allowedZones: ["service_chase"], serviceChases: [pair] };
    const south = wallEl("south", { x: 0, y: 0 }, { x: 5000, y: 0 }, { thickness: 100 });
    // Opposite direction, different thickness, shorter and lower. The clear gap is 50..200.
    const north = wallEl("north", { x: 4000, y: 275 }, { x: 1000, y: 275 }, { height: 2400 });
    const base = [levelEl(), systemEl(SYS_DCW, "Domestic Cold Water", "domestic_cold_water", "pipe"), south];
    const a = { x: 1025, y: 75, z: 25 };
    const b = { x: 3975, y: 175, z: 2375 };
    const pipe = (id: string, start = a, end = b) => ({
      ...pipeSegmentEl(id, start, end, { values: { "geometry.outer_diameter_mm": 20 } }),
      insulation: { kind: "wrap", thicknessMm: 10 } as const,
    });

    it("requires the full wrapped radius and reserve at both faces, common ends and vertical bounds", () => {
      const model = makeModel("chase", [...base, north, pipe("tangent"), pipe("reverse", b, a),
        pipe("south-face", { ...a, y: 74.99 }), pipe("north-face", a, { ...b, y: 175.01 }),
        pipe("start", { ...a, x: 1024 }), pipe("end", a, { ...b, x: 3976 }),
        pipe("bottom", { ...a, z: 24 }), pipe("top", a, { ...b, z: 2376 }),
        pipe("drop", { ...a, z: 2375 }, a), pipe("drift", { ...a, z: 2375 }, { ...a, y: 74 }),
        { ...pipe("unknown-od"), values: {}, size: { shape: "pipe", material: "copper", nominalMm: 7.123 } },
      ]);
      const report = evaluateRoutingZones(model, { rules: [rule] });
      expect(report.violations.map(v => v.segmentId).sort()).toEqual(
        ["bottom", "drift", "end", "north-face", "south-face", "start", "top", "unknown-od"]);
      expect(evaluateRoutingZones(model, { segmentIds: ["tangent"], rules: [{ ...rule,
        serviceChases: [{ ...pair, clearanceMm: 5.01 }] }] }).violations).toHaveLength(1);
    });

    it("checks only one named parallel pair with an explicit clear-gap limit", () => {
      const run = pipe("horizontal", { ...a, y: 120 }, { ...b, y: 120 });
      for (const other of [
        { ...north, id: asElementId("other") }, { ...north, deleted: true },
        { ...north, end: { ...north.end, y: 276 } },
        { ...north, start: { x: 4000, y: 3000 }, end: { x: 1000, y: 3000 } },
        { ...north, start: { x: 4000, y: 125 }, end: { x: 1000, y: 125 } },
        { ...north, bodyProfile: [{ atMm: 0, baseMm: 0, topMm: 2400 }, { atMm: 3000, baseMm: 0, topMm: 100 }] },
      ]) {
        expect(evaluateRoutingZones(makeModel("invalid", [...base, other, run]), { rules: [rule] }).violations).toHaveLength(1);
      }
      const model = makeModel("split", [...base, { ...north, end: { ...north.end, x: 2000 } },
        { ...north, id: asElementId("short"), start: { ...north.start, x: 1999 } }, run]);
      const split: RoutingZoneRule = { ...rule, serviceChases: [pair, { ...pair, wallIds: ["south", "short"] }] };
      expect(evaluateRoutingZones(model, { rules: [split] }).violations).toHaveLength(1);
    });

    it("requires both chase walls throughout the run and only prohibits embeds while they coexist", () => {
      const run = pipe("run", { ...a, y: 125 }, { ...b, y: 125 });
      const gone = { phaseCreated: "phase-existing", phaseDemolished: "phase-new" };
      const check = (first: Wall, second: Wall, segment: RunSegment, extra: Wall[] = []) =>
        evaluateRoutingZones(makeModel("phased", [base[0]!, base[1]!, first, second, segment, ...extra]), { rules: [rule] });
      expect(check({ ...south, ...gone }, north, run).violations).toMatchObject([{ segmentId: "run" }]);
      expect(check(south, { ...north, ...gone }, run).violations).toMatchObject([{ segmentId: "run" }]);
      expect(check(south, north, { ...run, ...gone }).violations).toMatchObject([{ segmentId: "run" }]);
      const block = wallEl("block", run.start, run.end, { wallType: "CMU", thickness: 80 });
      expect(check(south, north, run, [{ ...block, ...gone }]).violations).toEqual([]);
      expect(check(south, north, run, [{ ...block, phaseCreated: "phase-new", phaseDemolished: "phase-new" }]).violations)
        .toMatchObject([{ code: "routing_zone_disallowed_wall", wallId: "block" }]);
    });

    it("does not treat a clear run near a prohibited wall as an embed", () => {
      const cmu = { ...south, wallType: "CMU" };
      // Wrapped radius 15 mm plus 5 mm reserve, within the legacy cavity tolerance of 25 mm.
      const sample = (y: number) => ({ ...pipe("run", { ...a, y }, { ...b, y }),
        insulation: { kind: "wrap", thicknessMm: 5 } as const });
      const check = (y: number, r: RoutingZoneRule = rule) =>
        evaluateRoutingZones(makeModel("near", [base[0]!, base[1]!, cmu, north, sample(y)]), { rules: [r] }).violations;
      expect(check(70)).toEqual([]);
      expect(check(70, { ...rule, allowedZones: ["service_chase", "wall_cavity"] })).toEqual([]);
      expect(check(69.9)).toMatchObject([{ code: "routing_zone_violation", zoneDetected: "exposed" }]);
      expect(check(45)).toMatchObject([{ code: "routing_zone_disallowed_wall", wallId: "south" }]);
    });

    it("accepts rotated tangency, and an embedded wall prohibition still wins", () => {
      const rotate = <T extends { x: number; y: number }>(p: T) =>
        ({ ...p, x: (p.x - p.y) / Math.SQRT2, y: (p.x + p.y) / Math.SQRT2 });
      const turn = <T extends Wall | RunSegment>(e: T) => ({ ...e, start: rotate(e.start), end: rotate(e.end) });
      const run = pipe("run", { ...a, y: 125 }, { ...b, y: 125 });
      const shapes = [base[0]!, base[1]!, turn(south), turn(north), turn(run)];
      expect(evaluateRoutingZones(makeModel("rotated", shapes), { rules: [rule] }).violations).toEqual([]);
      // A 40 mm prohibited embed is shorter than the legacy minimum.
      const block = wallEl("block", run.start, { ...run.start, x: run.start.x + 40 }, { wallType: "CMU", thickness: 80 });
      const result = evaluateRoutingZones(makeModel("blocked", [...shapes, turn(block)]), { rules: [rule] });
      expect(result.violations).toMatchObject([{ code: "routing_zone_disallowed_wall", wallId: "block" }]);
    });

    it("round-trips pairs and rejects ambiguous or invalid settings", () => {
      const accepts = (serviceChases: unknown) =>
        commandSchema.safeParse({ type: "set_routing_zone_rules", rules: [{ ...rule, serviceChases }] }).success;
      expect(accepts([pair])).toBe(true);
      expect(readRoutingZoneRule(rule)).toEqual(rule);
      for (const bad of [undefined, [], [{ ...pair, wallIds: ["north", " north"] }], [{ ...pair, maxGapMm: 0 }],
        [{ ...pair, clearanceMm: -1 }], [{ ...pair, maxGapMm: Infinity }], [{ ...pair, wallIds: ["north"] }]]) {
        expect(accepts(bad)).toBe(false);
      }
    });
  });

  it("checks full wall-face clearance only on request, including wrap, explicit OD and riser drift", () => {
    const a = { x: 500, y: 30, z: 500 };
    const b = { ...a, x: 4_500 };
    const wrap = { kind: "wrap", thicknessMm: 12 } as const;
    const pipe = (id: string, start = a, end = b) =>
      pipeSegmentEl(id, start, end, { values: { "geometry.outer_diameter_mm": 20 } });
    const model = makeModel("rz-face-fit", [
      levelEl(),
      systemEl(SYS_DCW, "Domestic Cold Water", "domestic_cold_water", "pipe"),
      wallEl("w", { x: 0, y: 0 }, { x: 5_000, y: 0 }, { thickness: 100 }),
      pipe("bare"),
      { ...pipe("wrap"), insulation: wrap }, // 30 + 10 + 12 > 50 mm
      pipe("tangent", { ...a, y: 40 }, { ...b, y: 40 }),
      pipe("short-exposure", { ...a, y: 0 }, { ...b, y: 41 }),
      pipe("riser", a, { ...a, y: 44, z: 2_800 }),
      pipe("oversize", { ...a, y: 0 }, { ...b, y: 0 }),
    ]);
    const base: RoutingZoneRule = { ...CONCEAL_PIPE_RULE, allowedZones: ["wall_cavity"] };
    const check = (rule: RoutingZoneRule) => evaluateRoutingZones(model, { rules: [rule] }).violations.map(v => v.segmentId).sort();
    expect(check(base)).toEqual([]);
    const strict = { ...base, wallFaceClearanceMm: 0 };
    expect(check(strict)).toEqual(["riser", "short-exposure", "wrap"]);
    expect(check({ ...strict, wallFaceClearanceMm: 1 })).toEqual(["riser", "short-exposure", "tangent", "wrap"]);
    expect(check({ ...strict, wallFaceClearanceMm: 41 })).toHaveLength(6);
    expect(readRoutingZoneRule(strict)).toEqual(strict);
    expect(commandSchema.safeParse({ type: "set_routing_zone_rules", rules: [{ ...strict, wallFaceClearanceMm: -1 }] }).success).toBe(false);
  });

  it("uses outside width across domains and preserves wall prohibitions for oversized runs", () => {
    const a = { x: 500, y: 0, z: 500 };
    const b = { ...a, x: 4_500 };
    const model = makeModel("rz-width", [
      levelEl(), systemEl(SYS_SA, "Supply", "supply_air", "duct"),
      wallEl("w", { x: 0, y: 0 }, { x: 5_000, y: 0 }, { thickness: 310, wallType: "Concrete" }),
      { ...ductSegmentEl("liner", a, b), insulation: { kind: "liner", thicknessMm: 20 } },
      { ...ductSegmentEl("wrapped", a, b), insulation: { kind: "wrap", thicknessMm: 20 } },
    ]);
    const rule: RoutingZoneRule = { ...CONCEAL_PIPE_RULE, appliesTo: { domains: ["duct"] }, allowedZones: ["wall_cavity"], wallFaceClearanceMm: 5 };
    expect(evaluateRoutingZones(model, { rules: [rule] }).violations.map(v => v.code)).toEqual(["routing_zone_disallowed_wall", "routing_zone_disallowed_wall"]);
    expect(evaluateRoutingZones(model, { rules: [{ ...rule, disallowedWallTags: [] }] }).violations.map(v => v.segmentId)).toEqual(["wrapped"]);
  });

  it("accepts a tangent run along a rotated face but refuses a 0.001 mm overshoot", () => {
    const point = (x: number, offset: number) => ({
      x: x - offset / Math.SQRT2, y: x + offset / Math.SQRT2, z: 500,
    });
    const pipe = (id: string, offset: number) => pipeSegmentEl(id, point(715, offset), point(4_940, offset),
      { values: { "geometry.outer_diameter_mm": 20 } });
    const model = makeModel("rz-face-tangent", [
      levelEl(), systemEl(SYS_DCW, "Domestic Cold Water", "domestic_cold_water", "pipe"),
      wallEl("diagonal", { x: 0, y: 0 }, { x: 5_000, y: 5_000 }, { thickness: 100 }),
      pipe("flush", 40), pipe("outside", 40.001),
    ]);
    const rule: RoutingZoneRule = { ...CONCEAL_PIPE_RULE, allowedZones: ["wall_cavity"], wallFaceClearanceMm: 0 };
    expect(evaluateRoutingZones(model, { rules: [rule] }).violations.map(v => v.segmentId)).toEqual(["outside"]);
  });

  it("keeps strict roundoff in millimetres across wall seams and at exposed run and riser ends", () => {
    const at = (x: number, z = 500) => ({ x, y: 0, z });
    const model = makeModel("rz-face-seams", [
      levelEl(), systemEl(SYS_DCW, "Domestic Cold Water", "domestic_cold_water", "pipe"),
      wallEl("left", { x: 0, y: 0 }, { x: 5_000, y: 0 }),
      wallEl("right", { x: 5_000.001, y: 0 }, { x: 10_000, y: 0 }),
      pipeSegmentEl("touch", at(0), at(5_000)),
      pipeSegmentEl("seam", at(0), at(10_000)),
      pipeSegmentEl("end", at(10_000.001), at(6_000)),
      pipeSegmentEl("riser", at(500, 100), at(500, 3_200.001)),
    ]);
    const rule: RoutingZoneRule = { ...CONCEAL_PIPE_RULE, allowedZones: ["wall_cavity"] };
    expect(evaluateRoutingZones(model, { rules: [rule] }).violations).toEqual([]);
    const strict = evaluateRoutingZones(model, { rules: [{ ...rule, wallFaceClearanceMm: 5 }] });
    expect(strict.violations.map((v) => v.segmentId).sort()).toEqual(["end", "riser", "seam"]);
  });

  it("checks a short wall used for continuous coverage without treating a point contact as an embed", () => {
    const model = makeModel("rz-short-embed", [
      levelEl(), systemEl(SYS_DCW, "Domestic Cold Water", "domestic_cold_water", "pipe"),
      wallEl("left", { x: 0, y: 0 }, { x: 2_000, y: 0 }),
      wallEl("middle", { x: 2_000, y: 0 }, { x: 2_060, y: 0 }, { wallType: "Concrete" }),
      wallEl("right", { x: 2_060, y: 0 }, { x: 5_000, y: 0 }),
      pipeSegmentEl("crosses", { x: 500, y: 0, z: 500 }, { x: 4_500, y: 0, z: 500 }),
      pipeSegmentEl("ends", { x: 500, y: 0, z: 900 }, { x: 2_000, y: 0, z: 900 }),
    ]);
    const rule: RoutingZoneRule = { ...CONCEAL_PIPE_RULE, allowedZones: ["wall_cavity"], wallFaceClearanceMm: 0 };
    expect(evaluateRoutingZones(model, { rules: [rule] }).violations).toMatchObject([
      { code: "routing_zone_disallowed_wall", segmentId: "crosses", wallId: "middle" },
    ]);
    expect(evaluateRoutingZones(model, { rules: [{ ...rule, disallowedWallTags: [] }] }).violations).toEqual([]);
  });

  it("clips riser and sloping run containment to the wall height in both directions", () => {
    const low = { x: 500, y: 0, z: 500 };
    const high = { x: 500, y: 0, z: 4_500 };
    const model = makeModel("rz-wall-height", [
      levelEl(),
      systemEl(SYS_DCW, "Domestic Cold Water", "domestic_cold_water", "pipe"),
      wallEl("w", { x: 0, y: 0 }, { x: 5_000, y: 0 }, { height: 2_700 }),
      pipeSegmentEl("contained", low, { ...high, z: 2_600 }),
      pipeSegmentEl("riser", low, high),
      pipeSegmentEl("drop", high, low),
      pipeSegmentEl("sloping", low, { ...high, x: 4_500 }),
    ]);
    const report = evaluateRoutingZones(model, { rules: [{ ...CONCEAL_PIPE_RULE, allowedZones: ["wall_cavity"] }] });
    expect(report.checkedSegments).toBe(4);
    expect(report.violations.map((v) => v.segmentId).sort()).toEqual(["drop", "riser", "sloping"]);
  });

  it("resolves layered addon -> firm -> project overrides by rule id and specificity", () => {
    const addonRule: RoutingZoneRule = {
      id: "zz1061.pipe_concealment",
      label: "Add-on default pipe concealment",
      severity: "info",
      citation: { source: "Add-on defaults" },
      appliesTo: { domains: ["pipe"] },
      allowedZones: ["wall_cavity", "ceiling_plenum", "under_slab"],
    };
    const firmRule: RoutingZoneRule = {
      id: "zz1061.pipe_concealment",
      label: "Firm pipe concealment",
      severity: "warning",
      citation: { source: "Firm practice" },
      appliesTo: { domains: ["pipe"] },
      allowedZones: ["wall_cavity", "ceiling_plenum"],
    };
    const projectRule: RoutingZoneRule = {
      id: "zz1061.pipe_concealment",
      label: "Project pipe concealment",
      severity: "error",
      citation: { source: "Owner spec §22 05 00" },
      appliesTo: { domains: ["pipe"] },
      allowedZones: ["wall_cavity", "ceiling_plenum"],
      disallowedWallTags: ["cmu"],
    };
    const specificCopperRule: RoutingZoneRule = {
      id: "project.copper_plenum_only",
      label: "Copper piping in plenum only",
      severity: "error",
      citation: { source: "Owner spec §22 11 16" },
      appliesTo: { domains: ["pipe"], materials: ["copper"], systems: ["domestic_cold_water"] },
      allowedZones: ["ceiling_plenum"],
    };

    const pack = definePack(
      { id: "zz1061", name: "Routing zone defaults (test)", version: "1.0.0", kernel: `^${PACK_CONTRACT_VERSION}` },
      [contribute(ROUTING_ZONE_DEFAULT_POINT, [addonRule])],
    );
    const set = PackSet.create([pack]);

    withPackSet(set, () => {
      const sel = { domain: "pipe" as const, system: "domestic_cold_water", material: "copper" };

      const addonOnly = routingZoneRulesFor(sel);
      expect(addonOnly).toHaveLength(1);
      expect(addonOnly[0]?.layer).toBe("addon");
      expect(addonOnly[0]?.rule.severity).toBe("info");
      expect(addonOnly[0]?.replaces).toEqual([]);

      const withFirm = routingZoneRulesFor(sel, { firm: [firmRule] });
      expect(withFirm).toHaveLength(1);
      expect(withFirm[0]?.layer).toBe("firm");
      expect(withFirm[0]?.rule.severity).toBe("warning");
      expect(withFirm[0]?.replaces).toEqual(["addon"]);

      const withProject = routingZoneRulesFor(sel, { firm: [firmRule], project: [projectRule, specificCopperRule] });
      expect(withProject.map((r) => r.rule.id)).toEqual(["project.copper_plenum_only", "zz1061.pipe_concealment"]);
      expect(withProject[0]?.specificity).toBe(3);
      expect(withProject[1]?.layer).toBe("project");
      expect(withProject[1]?.rule.severity).toBe("error");
      expect(withProject[1]?.replaces).toEqual(["firm", "addon"]);
    });

    // Tolerant reader normalizes legacy/synonym zone names like "mechanical_space" -> "service_space".
    const tolerant = readRoutingZoneRule({
      id: "legacy.rule",
      label: "Legacy mechanical space rule",
      severity: "warning",
      citation: { source: "Legacy" },
      appliesTo: { domains: ["pipe"] },
      allowedZones: ["mechanical_space", "wall_cavity"],
      extraFutureField: 42,
    });
    expect(tolerant?.allowedZones).toEqual(["service_space", "wall_cavity"]);
  });

  it("classifies stud wall cavity, exposed office, exempt Mechanical Room, ceiling plenum, under_slab, shaft, and CMU parallel vs perpendicular", () => {
    const model = makeModel("rz-geometry", [
      levelEl(),
      systemEl(SYS_DCW, "Domestic Cold Water", "domestic_cold_water", "pipe"),
      // Occupied office: x [0, 6000], y [0, 6000], ceiling at 2743 mm
      spaceEl("sp-office", "101", "Office", 0, 0, 6_000, 6_000, { ceilingHeightMm: 2_743 }),
      // Mechanical room: x [6000, 12000], y [0, 6000]
      spaceEl("sp-mech", "102", "Mechanical Room", 6_000, 0, 12_000, 6_000, { ceilingHeightMm: 3_000 }),
      // Shaft: x [12000, 14000], y [0, 2000]
      spaceEl("sp-shaft", "103", "Pipe Shaft", 12_000, 0, 14_000, 2_000),
      // Stud wall inside office along y = 1000
      wallEl("w-stud", { x: 500, y: 1_000 }, { x: 5_500, y: 1_000 }, { wallType: "Interior 2x4 Stud", thickness: 120 }),
      // CMU wall along y = 4000
      wallEl("w-cmu", { x: 500, y: 4_000 }, { x: 5_500, y: 4_000 }, { wallType: "CMU 8in", thickness: 200 }),
      // Fire-rated wall along y = 5200
      wallEl("w-fire", { x: 500, y: 5_200 }, { x: 5_500, y: 5_200 }, { wallType: "2-Hr Partition", thickness: 150, values: { fire_rating_hr: 2 } }),
      // 1. Pipe inside stud wall cavity -> PASS
      pipeSegmentEl("p-stud", { x: 1_000, y: 1_000, z: 1_200 }, { x: 4_500, y: 1_000, z: 1_200 }),
      // 2. Exposed pipe in Office -> FAIL (routing_zone_violation, zoneDetected: "exposed")
      pipeSegmentEl("p-exposed-office", { x: 1_000, y: 2_500, z: 1_500 }, { x: 4_500, y: 2_500, z: 1_500 }),
      // 3. Exposed pipe in Mechanical Room (exempt) -> PASS
      pipeSegmentEl("p-exposed-mech", { x: 7_000, y: 2_500, z: 1_500 }, { x: 10_500, y: 2_500, z: 1_500 }),
      // 4. Pipe above office ceiling (3000 > 2743) -> PASS (ceiling_plenum)
      pipeSegmentEl("p-plenum", { x: 1_000, y: 2_500, z: 3_000 }, { x: 4_500, y: 2_500, z: 3_000 }),
      // 5. Pipe embedded parallel inside CMU 8in wall -> FAIL (routing_zone_disallowed_wall)
      pipeSegmentEl("p-cmu-parallel", { x: 1_000, y: 4_000, z: 1_500 }, { x: 4_500, y: 4_000, z: 1_500 }),
      // 6. Perpendicular penetration crossing CMU 8in wall at ceiling plenum height -> PASS (NOT flagged as CMU embed!)
      pipeSegmentEl("p-cmu-perp", { x: 3_000, y: 3_400, z: 2_900 }, { x: 3_000, y: 4_600, z: 2_900 }),
      // 7. Unsleeved parallel pipe inside 2-Hr fire wall -> FAIL (fire_rated_without_sleeve)
      pipeSegmentEl("p-fire-unsleeved", { x: 1_000, y: 5_200, z: 1_500 }, { x: 3_000, y: 5_200, z: 1_500 }),
      // 8. Sleeved parallel pipe inside 2-Hr fire wall -> PASS
      pipeSegmentEl("p-fire-sleeved", { x: 3_200, y: 5_200, z: 1_500 }, { x: 5_000, y: 5_200, z: 1_500 }, { values: { sleeve: true } }),
      // 9. Pipe below slab (z = -300) -> FAIL under wall_cavity/ceiling_plenum rule with zoneDetected: "under_slab"
      pipeSegmentEl("p-under-slab", { x: 1_000, y: 2_000, z: -300 }, { x: 3_000, y: 2_000, z: -300 }),
      // 10. Pipe inside shaft -> PASS via exemptSpacePatterns ("shaft")
      pipeSegmentEl("p-shaft", { x: 12_500, y: 500, z: 1_500 }, { x: 13_500, y: 1_500, z: 1_500 }),
    ]);

    const report = evaluateRoutingZones(model, { rules: [CONCEAL_PIPE_RULE] });
    expect(report.ruleCount).toBe(1);
    expect(report.checkedSegments).toBe(10);

    const bySeg = new Map(report.violations.map((v) => [v.segmentId, v]));

    // Passing segments
    expect(bySeg.has(asElementId("p-stud"))).toBe(false);
    expect(bySeg.has(asElementId("p-exposed-mech"))).toBe(false);
    expect(bySeg.has(asElementId("p-plenum"))).toBe(false);
    expect(bySeg.has(asElementId("p-cmu-perp"))).toBe(false);
    expect(bySeg.has(asElementId("p-fire-sleeved"))).toBe(false);
    expect(bySeg.has(asElementId("p-shaft"))).toBe(false);

    // Failing segments
    const exposedOffice = bySeg.get(asElementId("p-exposed-office"));
    expect(exposedOffice?.code).toBe("routing_zone_violation");
    expect(exposedOffice?.zoneDetected).toBe("exposed");
    expect(exposedOffice?.elementIds).toEqual([asElementId("p-exposed-office")]);
    expect(exposedOffice?.message).toContain("Office");

    const cmuEmbed = bySeg.get(asElementId("p-cmu-parallel"));
    expect(cmuEmbed?.code).toBe("routing_zone_disallowed_wall");
    expect(cmuEmbed?.elementIds).toEqual([asElementId("p-cmu-parallel"), asElementId("w-cmu")]);
    expect(cmuEmbed?.matchedWallTag).toBe("cmu");
    expect(cmuEmbed?.message).toContain("p-cmu-parallel");
    expect(cmuEmbed?.message).toContain("CMU 8in");

    const fireUnsleeved = bySeg.get(asElementId("p-fire-unsleeved"));
    expect(fireUnsleeved?.code).toBe("routing_zone_disallowed_wall");
    expect(fireUnsleeved?.matchedWallTag).toBe("fire_rated_without_sleeve");
    expect(fireUnsleeved?.elementIds).toEqual([asElementId("p-fire-unsleeved"), asElementId("w-fire")]);

    const underSlab = bySeg.get(asElementId("p-under-slab"));
    expect(underSlab?.code).toBe("routing_zone_violation");
    expect(underSlab?.zoneDetected).toBe("under_slab");

    // Re-evaluating with under_slab + service_space allowed and NO exemptSpacePatterns verifies direct zone classification.
    const directZoneRule: RoutingZoneRule = {
      id: "project.direct_zones",
      label: "Direct zone test",
      severity: "warning",
      citation: { source: "Test" },
      appliesTo: { domains: ["pipe"] },
      allowedZones: ["wall_cavity", "ceiling_plenum", "under_slab", "shaft", "service_space"],
    };
    const directReport = evaluateRoutingZones(model, { rules: [directZoneRule] });
    expect(directReport.violations.map((v) => v.segmentId)).toEqual([asElementId("p-exposed-office")]);
  });

  it("checks both ends of a run against the local ceiling plane, including a descending run", () => {
    // The ceiling rises from 2500 at x=1000 to 2900 at x=5000. Both runs clear its midpoint at 2700.
    const west = { x: 1_000, y: 2_000, z: 2_750 };
    const east = { x: 5_000, y: 2_000, z: 2_750 };
    const model = makeModel("rz-plenum-ends", [
      levelEl(),
      systemEl(SYS_DCW, "Domestic Cold Water", "domestic_cold_water", "pipe"),
      { ...ceilingEl("slope", 0, 0, 6_000, 6_000, 2_400, "sloped"), slope: { pitch: 0.1, directionDeg: 0 } },
      pipeSegmentEl("west-east", west, east),
      pipeSegmentEl("east-west", east, west),
      pipeSegmentEl("clear", { ...east, z: 3_000 }, west),
      pipeSegmentEl("drop", { ...west, z: 3_000 }, { ...west, z: 2_300 }),
    ]);
    const report = evaluateRoutingZones(model, { rules: [{ ...CONCEAL_PIPE_RULE, allowedZones: ["ceiling_plenum"] }] });
    expect(report.checkedSegments).toBe(4);
    expect(report.violations.map((v) => v.segmentId).sort()).toEqual(["drop", "east-west", "west-east"]);
  });

  it("uses names, assigned uses and explicit flags for routing, never notes, numbers or unrelated values", () => {
    const office = spaceEl("space", "101", "Office", 0, 0, 4_000, 3_000);
    const room: Room = {
      id: asElementId("room"), kind: "room", name: "Office", number: "102", version: 1, authoredRev: {},
      outline: [{ x: 0, y: 0 }, { x: 4_000, y: 0 }, { x: 4_000, y: 3_000 }, { x: 0, y: 3_000 }],
      areaSqM: 12,
    };
    const rules: RoutingZoneRule[] = [
      CONCEAL_PIPE_RULE,
      { ...CONCEAL_PIPE_RULE, allowedZones: ["service_space", "shaft"], exemptSpacePatterns: [] },
    ];
    const check = (area: Space | Room, allowed: boolean) => {
      const model = makeModel("rz-explicit", [
        levelEl(), systemEl(SYS_DCW, "Domestic Cold Water", "domestic_cold_water", "pipe"), area,
        pipeSegmentEl("run", { x: 1_000, y: 1_000, z: 1_500 }, { x: 3_000, y: 1_000, z: 1_500 }),
      ]);
      for (const rule of rules) {
        const report = evaluateRoutingZones(model, { rules: [rule] });
        expect(report.checkedSegments).toBe(1);
        expect(report.violations.map(v => [v.zoneDetected, v.spaceName])).toEqual(
          allowed ? [] : [["exposed", `${area.name} ${area.number}`]],
        );
      }
    };
    check({ ...office, note: "Mechanical engineer to review" }, false);
    for (const area of [office, room]) {
      check({ ...area, values: { finish: "Utility gray", exposed_routing: false } }, false);
      check({ ...area, values: { comment: "Check shaft clearance" } }, false);
      check({ ...area, number: "MECHANICAL-101" }, false);
      check({ ...area, name: "Mechanical Room" }, true);
      check({ ...area, values: { exposed_ceiling: true } }, true);
    }
    check({ ...office, use: { libraryId: "firm", useId: "u1", name: "Utility" } }, true);
    check({ ...office, use: { libraryId: "firm", useId: "shaft" } }, true);
    check({ ...office, values: { exposed: true } }, true);
    check({ ...room, values: { exposed_routing: true } }, true);
  });

  it("does not extend a space exemption or service zone to an exposed end in a neighboring office", () => {
    const plant = { x: 1_000, y: 1_000, z: 1_500 };
    const office = { ...plant, x: 7_000 };
    const model = makeModel("rz-space-ends", [
      levelEl(),
      systemEl(SYS_DCW, "Domestic Cold Water", "domestic_cold_water", "pipe"),
      spaceEl("plant", "101", "Mechanical Room", 0, 0, 5_000, 2_000),
      spaceEl("office", "102", "Office", 5_000, 0, 8_000, 2_000, { ceilingHeightMm: 2_500 }),
      pipeSegmentEl("inward", office, plant),
      pipeSegmentEl("outward", plant, office),
      pipeSegmentEl("inside", plant, { ...plant, x: 4_000 }),
    ]);
    const rules: RoutingZoneRule[] = [
      CONCEAL_PIPE_RULE,
      { ...CONCEAL_PIPE_RULE, allowedZones: ["service_space"], exemptSpacePatterns: [] },
    ];
    for (const rule of rules) {
      const report = evaluateRoutingZones(model, { rules: [rule] });
      expect(report.checkedSegments).toBe(3);
      expect(report.violations.map((v) => v.segmentId).sort()).toEqual(["inward", "outward"]);
      expect(report.violations.map((v) => v.spaceId)).toEqual(["office", "office"]);
    }
  });

  it("rejects an exposed end of a riser whose midpoint is below the floor", () => {
    const below = { x: 1_000, y: 2_000, z: -900 };
    const above = { ...below, z: 300 };
    const model = makeModel("rz-slab-ends", [
      levelEl(),
      systemEl(SYS_DCW, "Domestic Cold Water", "domestic_cold_water", "pipe"),
      pipeSegmentEl("ascending", below, above),
      pipeSegmentEl("descending", above, below),
      pipeSegmentEl("clear", below, { ...below, z: -300 }),
    ]);
    const report = evaluateRoutingZones(model, { rules: [{ ...CONCEAL_PIPE_RULE, allowedZones: ["under_slab"] }] });
    expect(report.checkedSegments).toBe(3);
    expect(report.violations.map((v) => v.segmentId).sort()).toEqual(["ascending", "descending"]);
  });

  it("honors explicit ceiling elements ahead of space ceilingHeightMm and supports second trades (conduit & duct)", () => {
    const model = makeModel("rz-second-trade", [
      levelEl(),
      systemEl(SYS_EMT, "Branch Power EMT", "power", "conduit"),
      systemEl(SYS_SA, "Supply Air", "supply_air", "duct"),
      spaceEl("sp-lobby", "100", "Lobby", 0, 0, 8_000, 8_000, { ceilingHeightMm: 3_200 }),
      // Explicit drop ceiling at 2500 mm overrides space ceilingHeightMm (3200 mm)
      ceilingEl("ceil-lobby", 0, 0, 8_000, 8_000, 2_500, "flat"),
      // Conduit at 2700 mm is ABOVE the 2500 mm ceiling element -> PASSES ceiling_plenum
      conduitSegmentEl("c-above", { x: 1_000, y: 2_000, z: 2_700 }, { x: 5_000, y: 2_000, z: 2_700 }),
      // Conduit at 2100 mm is BELOW the 2500 mm ceiling element -> FAILS
      conduitSegmentEl("c-below", { x: 1_000, y: 3_000, z: 2_100 }, { x: 5_000, y: 3_000, z: 2_100 }),
      // Duct at 2100 mm is BELOW the 2500 mm ceiling element -> FAILS duct rule
      ductSegmentEl("d-below", { x: 1_000, y: 5_000, z: 2_100 }, { x: 5_000, y: 5_000, z: 2_100 }),
    ]);

    const emtRule: RoutingZoneRule = {
      id: "elec.emt_concealed",
      label: "Conceal EMT in Lobby",
      severity: "error",
      citation: { source: "Electrical Spec §26 05 33" },
      appliesTo: { domains: ["conduit"], materials: ["emt"] },
      allowedZones: ["wall_cavity", "ceiling_plenum"],
    };
    const ductRule: RoutingZoneRule = {
      id: "hvac.duct_plenum",
      label: "Keep supply ductwork above ceiling",
      severity: "warning",
      citation: { source: "HVAC Spec §23 31 00" },
      appliesTo: { domains: ["duct"] },
      allowedZones: ["ceiling_plenum"],
    };

    const report = evaluateRoutingZones(model, { rules: [emtRule, ductRule] });
    expect(report.ruleCount).toBe(2);
    expect(report.checkedSegments).toBe(3);
    expect(report.violations.map((v) => ({ id: v.segmentId, rule: v.ruleId, sev: v.severity }))).toEqual([
      { id: asElementId("c-below"), rule: "elec.emt_concealed", sev: "error" },
      { id: asElementId("d-below"), rule: "hvac.duct_plenum", sev: "warning" },
    ]);
  });

  it("does not infer a plenum from a room or rule height where the ceiling is open to structure", () => {
    const model = makeModel("rz-open-ceiling", [
      levelEl(),
      systemEl(SYS_DCW, "Domestic Cold Water", "domestic_cold_water", "pipe"),
      spaceEl("office", "101", "Office", 0, 0, 6_000, 3_000, { ceilingHeightMm: 2_600 }),
      ceilingEl("open", 0, 0, 6_000, 9_000, 4_000, "open_to_structure"),
      ceilingEl("cloud", 0, 6_000, 6_000, 9_000, 2_500, "cloud"),
      pipeSegmentEl("room-height", { x: 1_000, y: 1_000, z: 2_800 }, { x: 5_000, y: 1_000, z: 2_800 }),
      pipeSegmentEl("rule-height", { x: 1_000, y: 4_000, z: 2_800 }, { x: 5_000, y: 4_000, z: 2_800 }),
      pipeSegmentEl("above-cloud", { x: 1_000, y: 7_000, z: 2_800 }, { x: 5_000, y: 7_000, z: 2_800 }),
    ]);
    const rule: RoutingZoneRule = { ...CONCEAL_PIPE_RULE, allowedZones: ["ceiling_plenum"], plenumClearanceMm: 2_700 };
    const report = evaluateRoutingZones(model, { rules: [rule] });
    expect(report.checkedSegments).toBe(3);
    expect(report.violations.map((v) => v.segmentId).sort()).toEqual(["room-height", "rule-height"]);
    expect(evaluateRoutingZones(model, { rules: [{ ...rule, exemptSpacePatterns: ["exposed"] }] }).violations).toEqual([]);
  });

  it("persists project rules via set_routing_zone_rules, round-trips undo/redo, and integrates with FINDING_SOURCE_POINT", () => {
    const base = makeModel("rz-findings", [
      levelEl(),
      systemEl(SYS_DCW, "Domestic Cold Water", "domestic_cold_water", "pipe"),
      spaceEl("sp-office", "101", "Office", 0, 0, 6_000, 6_000, { ceilingHeightMm: 2_743 }),
      pipeSegmentEl("p-1", { x: 1_000, y: 2_500, z: 1_500 }, { x: 4_500, y: 2_500, z: 1_500 }),
    ]);

    // 1. Unconfigured model emits 0 routing-zone findings in FindingLedger.
    const ledger = new FindingLedger();
    ledger.open(base);
    expect(ledger.findings().filter((f) => f.source.kind === ROUTING_ZONE_FINDING_KIND)).toEqual([]);

    // 2. Persist project rules through commandSchema + planCommit.
    const setCmd = commandSchema.parse({ type: "set_routing_zone_rules", rules: [CONCEAL_PIPE_RULE] });
    const committed = withUpgradePolicy(() => true, () =>
      planCommit(
        base,
        [],
        { idempotencyKey: "rz-set-1", baseRevision: base.revision, actor: ACTOR, command: setCmd },
        () => "2026-12-14T12:00:00.000Z",
      ),
    );
    expect(committed.ok).toBe(true);
    if (!committed.ok) throw new Error(committed.error.message);

    const configured = committed.model;
    expect(organizationOf(configured).routingZoneRules).toHaveLength(1);
    expect(configured.elements[ORGANIZATION_ROUTING_ZONES_ID]?.kind).toBe("organization");

    // 3. FindingLedger picks up the violation automatically on apply & fresh open.
    const changedIds = committed.changeset.elements.map((e) => e.id as string);
    ledger.apply(configured, changedIds);
    const activeFindings = ledger.findings().filter((f) => f.source.kind === ROUTING_ZONE_FINDING_KIND);
    expect(activeFindings).toHaveLength(1);
    expect(activeFindings[0]?.source.id).toBe(CONCEAL_PIPE_RULE.id);
    expect(activeFindings[0]?.subjects).toEqual(["p-1"]);
    expect(activeFindings[0]?.severity).toBe("warning");

    // 4. Incremental segment edit moving the pipe into the ceiling plenum retires the finding.
    const movedPipe = pipeSegmentEl("p-1", { x: 1_000, y: 2_500, z: 3_000 }, { x: 4_500, y: 2_500, z: 3_000 });
    const afterMove: ModelState = {
      ...configured,
      revision: asRevision(configured.revision + 1),
      elements: { ...configured.elements, "p-1": movedPipe },
    };
    const delta = ledger.apply(afterMove, ["p-1"]);
    expect(delta.removed).toHaveLength(1);
    expect(ledger.findings().filter((f) => f.source.kind === ROUTING_ZONE_FINDING_KIND)).toEqual([]);

    // 5. Undo clears persisted rules cleanly; clearing rules via empty list also works.
    const undoRes = withUpgradePolicy(() => true, () =>
      planCommit(
        configured,
        [committed.changeset],
        {
          idempotencyKey: "rz-undo-1",
          baseRevision: configured.revision,
          actor: ACTOR,
          command: commandSchema.parse({ type: "undo", revision: committed.changeset.revision }),
        },
        () => "2026-12-14T12:01:00.000Z",
      ),
    );
    expect(undoRes.ok).toBe(true);
    if (!undoRes.ok) throw new Error(undoRes.error.message);
    expect(organizationOf(undoRes.model).routingZoneRules).toEqual([]);

    const clearRes = executeCommand(configured, { type: "set_routing_zone_rules", rules: [] });
    expect(clearRes.ok).toBe(true);
    if (!clearRes.ok) throw new Error(clearRes.error.message);
    expect(organizationOf(clearRes.model).routingZoneRules).toEqual([]);
  });

  it("scales cleanly via the uniform 2D spatial grid (200 segments + 100 walls < 200 ms)", () => {
    const elements: BimElement[] = [
      levelEl(),
      systemEl(SYS_DCW, "Domestic Cold Water", "domestic_cold_water", "pipe"),
    ];
    // 20 office spaces in a 5x4 grid (each 8m x 8m)
    for (let gx = 0; gx < 5; gx++) {
      for (let gy = 0; gy < 4; gy++) {
        const x0 = gx * 8_000;
        const y0 = gy * 8_000;
        elements.push(spaceEl(`sp-${gx}-${gy}`, `${gx}${gy}`, "Office", x0, y0, x0 + 8_000, y0 + 8_000, { ceilingHeightMm: 2_743 }));
      }
    }
    // 100 stud walls distributed across the floorplate
    for (let i = 0; i < 100; i++) {
      const row = Math.floor(i / 10);
      const col = i % 10;
      const x0 = col * 4_000 + 200;
      const y0 = row * 3_200 + 500;
      elements.push(wallEl(`w-${i}`, { x: x0, y: y0 }, { x: x0 + 3_400, y: y0 }, { wallType: "Interior 2x4 Stud", thickness: 120 }));
    }
    // 200 pipe segments: 100 inside stud walls (pass) + 100 exposed in offices (fail)
    for (let i = 0; i < 100; i++) {
      const row = Math.floor(i / 10);
      const col = i % 10;
      const x0 = col * 4_000 + 400;
      const y0 = row * 3_200 + 500;
      elements.push(pipeSegmentEl(`p-wall-${i}`, { x: x0, y: y0, z: 1_200 }, { x: x0 + 2_800, y: y0, z: 1_200 }));
      elements.push(pipeSegmentEl(`p-exp-${i}`, { x: x0, y: y0 + 1_200, z: 1_500 }, { x: x0 + 2_800, y: y0 + 1_200, z: 1_500 }));
    }

    const model = makeModel("rz-perf", elements);
    const t0 = performance.now();
    const report = evaluateRoutingZones(model, { rules: [CONCEAL_PIPE_RULE] });
    const elapsedMs = performance.now() - t0;

    expect(report.checkedSegments).toBe(200);
    expect(report.violations).toHaveLength(100);
    expect(elapsedMs).toBeLessThan(200);
  });
});
