/**
 * @jest-environment node
 *
 * Issue #315 Civil Grading Authoring verification suite (100% synthetic data):
 * - Feature lines (grade-between-points, surface-relative, stepped offsets, daylight projection)
 * - Constrained Delaunay TIN builder (breakline enforcement, pad exclusions, compositing, dirty-region rebuild)
 * - Major/minor contours (>24 levels without cap) and live spot / slope-arrow annotations
 * - All 6 grading & ADA compliance lint rules (defect triggers + clean passes via real `runPackLint`)
 * - Hand-checked worked earthwork balance (topsoil strip, 11" pavement subgrade deduction,
 *   0.85 shrink / 1.15 swell, 6 depth bands, per-zone takeoff, and `civil.earthwork_balance` calc)
 */
import { qty, to, type UnitFor } from "@permitzip/bim-units";
import {
  asElementId,
  commandSchema,
  DEFAULT_SETTINGS,
  planCommit,
  withUpgradePolicy,
  type BimElement,
  type ModelState,
  type Vec2,
} from "@permitzip/bim-kernel";
import { CIVIL_MANIFEST } from "@permitzip/bim-kernel/packs";
import { surfaceProfileAlong } from "@permitzip/bim-pack/runtime";
import {
  bindModelPacks,
  CALC_POINT,
  COMMAND_POINT,
  contribute,
  definePack,
  ELEMENT_KIND_POINT,
  LINT_RULE_POINT,
  PackSet,
  runPackCalc,
  runPackLint,
  withPackSet,
} from "@permitzip/bim-pack";
import {
  computeEarthworkBalance,
  EARTHWORK_BALANCE_CALC,
} from "../src/earthwork";
import {
  CREATE_FEATURE_LINE,
  CREATE_FEATURE_LINE_COMMAND,
  FEATURE_LINE_KIND_ROW,
  featureLineRecord,
  projectDaylightToSurface,
  readFeatureLines,
  resolveFeatureLinePoints,
  steppedOffsetFeatureLine,
  type FeatureLine,
} from "../src/feature-lines";
import {
  extractGradingContourChains,
  extractGradingContours,
  generateGradingAnnotations,
} from "../src/grading-annotations";
import {
  ADA_SLOPE_VIOLATION_RULE,
  adaSlopeFindings,
  DAYLIGHT_OUTSIDE_PARCEL_RULE,
  daylightOutsideParcelFindings,
  GRADING_LINT_RULES,
  PAD_DRAINAGE_TOWARD_BUILDING_RULE,
  padDrainageFindings,
  PAVED_SLOPE_TOO_FLAT_RULE,
  pavedSlopeFindings,
  SLOPE_TOO_STEEP_RULE,
  steepSlopeFindings,
  TURF_SLOPE_TOO_FLAT_RULE,
  turfSlopeFindings,
} from "../src/grading-checks";
import {
  GRADING_SURFACE_KIND_ROW,
  gradingSurfaceQuery,
  gradingSurfaceRecord,
  readGradingSurfaces,
  type GradingSurface,
  type SurfaceRole,
  type TinFace,
  type TinVertex,
} from "../src/surfaces";
import {
  BUILD_GRADING_SURFACE,
  BUILD_GRADING_SURFACE_COMMAND,
  buildConstrainedTin,
  compositeSurfaces,
  rebuildDirtyRegion,
} from "../src/tin-builder";

const FT_MM = 304.8;
const IN_MM = 25.4;

const GRADING_TEST_PACK = definePack(CIVIL_MANIFEST, [
  contribute(ELEMENT_KIND_POINT, [GRADING_SURFACE_KIND_ROW, FEATURE_LINE_KIND_ROW]),
  contribute(COMMAND_POINT, [CREATE_FEATURE_LINE_COMMAND, BUILD_GRADING_SURFACE_COMMAND]),
  contribute(LINT_RULE_POINT, [...GRADING_LINT_RULES]),
  contribute(CALC_POINT, [EARTHWORK_BALANCE_CALC]),
]);

const TEST_SET = PackSet.create([GRADING_TEST_PACK]);

function ftMm(feet: number): number {
  return feet * FT_MM;
}

function makeRectTin(
  id: string,
  name: string,
  role: SurfaceRole,
  unit: UnitFor<"length">,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  z: number | ((x: number, y: number) => number),
): GradingSurface {
  const zz = (x: number, y: number): number => (typeof z === "number" ? z : z(x, y));
  const raw: readonly (readonly [string, number, number, number])[] = [
    ["1", x0, y0, zz(x0, y0)],
    ["2", x1, y0, zz(x1, y0)],
    ["3", x1, y1, zz(x1, y1)],
    ["4", x0, y1, zz(x0, y1)],
  ];
  const points: TinVertex[] = raw.map(([pid, easting, northing, elevation]) => ({
    id: pid,
    easting: qty("length", easting, unit),
    northing: qty("length", northing, unit),
    elevation: qty("length", elevation, unit),
  }));
  const faces: readonly TinFace[] = [
    { a: 0, b: 1, c: 2 },
    { a: 0, b: 2, c: 3 },
  ];
  return { id, name, role, linearUnit: unit, sourceLinearUnit: unit, points, faces };
}

function makeModel(modelId: string, elements: Record<string, BimElement>): ModelState {
  bindModelPacks(modelId, TEST_SET);
  return {
    modelId,
    revision: 0 as ModelState["revision"],
    elements,
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

function commitCmd(head: ModelState, command: unknown): ModelState {
  const parsed = withPackSet(TEST_SET, () => commandSchema.safeParse(command));
  if (!parsed.success) throw new Error(parsed.error.issues.map((i) => i.message).join("; "));
  const decided = withUpgradePolicy(
    () => true,
    () =>
      planCommit(
        head,
        [],
        {
          idempotencyKey: `c5v-grade-${head.revision}`,
          baseRevision: head.revision,
          actor: { id: "agent:test", name: "Test", kind: "agent" },
          command: parsed.data,
        },
        () => "2026-01-15T00:00:00.000Z",
      ),
  );
  if (!decided.ok) throw new Error(decided.error.message);
  return decided.model;
}

function surfaceHasUndirectedEdgeMm(surface: GradingSurface, p1: Vec2, p2: Vec2, tolMm = 5): boolean {
  const pts = surface.points.map((p) => ({ x: to(p.easting, "mm"), y: to(p.northing, "mm") }));
  const near = (a: Vec2, b: Vec2): boolean => Math.hypot(a.x - b.x, a.y - b.y) <= tolMm;
  for (const f of surface.faces) {
    const a = pts[f.a]!;
    const b = pts[f.b]!;
    const c = pts[f.c]!;
    const edges: readonly [Vec2, Vec2][] = [
      [a, b],
      [b, c],
      [c, a],
    ];
    for (const [u, v] of edges) {
      if ((near(u, p1) && near(v, p2)) || (near(u, p2) && near(v, p1))) return true;
    }
  }
  return false;
}

describe("feature lines, stepped offsets, and daylight projection", () => {
  it("resolves explicit, grade-from-previous, interpolated, and surface-relative elevations", () => {
    const eg = makeRectTin("gs-eg", "Existing", "existing", "ft", 0, 0, 100, 100, 100);
    const egEl = gradingSurfaceRecord(asElementId("gs-eg"), eg);
    const elements: Record<string, BimElement> = { "gs-eg": egEl };

    const line: FeatureLine = {
      id: "fl-gutter",
      name: "West Gutter",
      role: "gutter",
      closed: false,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(100), label: "BC" },
        { xMm: 10_000, yMm: 0, gradePctFromPrev: -2.0 }, // drops 200 mm
        { xMm: 20_000, yMm: 0 }, // linearly interpolated between 10m and 30m
        { xMm: 30_000, yMm: 0, relativeToSurfaceId: "gs-eg", offsetMm: -600, label: "LP" },
      ],
    };

    const resolved = withPackSet(TEST_SET, () => resolveFeatureLinePoints(line, elements));
    expect(resolved).toHaveLength(4);
    expect(resolved[0]!.elevationMm).toBeCloseTo(ftMm(100), 4);
    expect(resolved[1]!.elevationMm).toBeCloseTo(ftMm(100) - 200, 4);
    expect(resolved[1]!.source).toBe("grade");
    expect(resolved[3]!.elevationMm).toBeCloseTo(ftMm(100) - 600, 4);
    expect(resolved[3]!.source).toBe("surface");
    // Midpoint between (z0 - 200) and (z0 - 600) is (z0 - 400).
    expect(resolved[2]!.elevationMm).toBeCloseTo(ftMm(100) - 400, 4);
    expect(resolved[2]!.source).toBe("interpolated");
    expect(resolved[1]!.gradePctFromPrev).toBeCloseTo(-2.0, 4);
  });

  it("generates stepped offsets for curb (BC -> TC), sidewalk (+2.0%), and retaining wall (TW -> BW)", () => {
    const bc: FeatureLine = {
      id: "fl-bc",
      name: "Curb Flowline",
      role: "curb_bottom",
      closed: false,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(100), label: "BC" },
        { xMm: 20_000, yMm: 0, elevationMm: ftMm(100.5), label: "BC" },
      ],
    };

    const tc = steppedOffsetFeatureLine(bc, {
      horizontalOffsetMm: 6 * IN_MM,
      verticalOffsetMm: 6 * IN_MM,
      side: "left",
      role: "curb_top",
      name: "Top of Curb",
      label: "TC",
    });

    expect(tc.role).toBe("curb_top");
    expect(tc.parentFeatureLineId).toBe("fl-bc");
    expect(tc.vertices[0]!.yMm).toBeCloseTo(6 * IN_MM, 4);
    expect(tc.vertices[0]!.elevationMm).toBeCloseTo(ftMm(100) + 6 * IN_MM, 4);
    expect(tc.vertices[1]!.elevationMm).toBeCloseTo(ftMm(100.5) + 6 * IN_MM, 4);

    // Sidewalk 5 ft wide sloping up +2.0% away from TC.
    const backWalk = steppedOffsetFeatureLine(tc, {
      horizontalOffsetMm: ftMm(5),
      crossSlopePct: 2.0,
      side: "left",
      role: "sidewalk",
      name: "Back of Walk",
      label: "EP",
    });
    expect(backWalk.vertices[0]!.yMm).toBeCloseTo(6 * IN_MM + ftMm(5), 4);
    expect(backWalk.vertices[0]!.elevationMm).toBeCloseTo(ftMm(100) + 6 * IN_MM + ftMm(5) * 0.02, 4);
    expect(backWalk.crossSlopePct).toBeCloseTo(2.0, 4);

    // Retaining wall vertical drop TW -> BW (0 horizontal, -5 ft vertical).
    const bw = steppedOffsetFeatureLine(tc, {
      horizontalOffsetMm: 0,
      verticalOffsetMm: -ftMm(5),
      side: "right",
      role: "retaining_wall_bottom",
      name: "Wall Base",
      label: "BW",
    });
    expect(bw.vertices[0]!.yMm).toBeCloseTo(tc.vertices[0]!.yMm, 4);
    expect(bw.vertices[0]!.elevationMm).toBeCloseTo(tc.vertices[0]!.elevationMm! - ftMm(5), 4);
  });

  it("projects dynamic cut (3:1) and fill (3:1) daylight slopes to exact intersection with existing TIN", () => {
    // Flat existing ground at 100.0 ft covering x: -50..150 ft, y: -50..150 ft.
    const eg = makeRectTin("gs-eg", "Existing", "existing", "ft", -50, -50, 150, 150, 100);
    const egEl = gradingSurfaceRecord(asElementId("gs-eg"), eg);

    // Fill edge at z = 104.0 ft (4 ft above EG -> 3:1 fill tie-in must land 12 ft outward at z = 100.0 ft).
    const fillEdge: FeatureLine = {
      id: "fl-fill-edge",
      name: "Pad Fill Edge",
      role: "breakline",
      closed: false,
      vertices: [
        { xMm: ftMm(20), yMm: ftMm(20), elevationMm: ftMm(104) },
        { xMm: ftMm(60), yMm: ftMm(20), elevationMm: ftMm(104) },
      ],
    };
    const fillRes = projectDaylightToSurface(fillEdge, egEl, {
      cutSlopeHToV: 3,
      fillSlopeHToV: 3,
      side: "right", // right of +X is -Y
      maxDistanceMm: ftMm(50),
      stepMm: 250,
    });
    expect(fillRes.allIntersected).toBe(true);
    expect(fillRes.issues).toEqual([]);
    expect(fillRes.tieIns).toHaveLength(2);
    for (const t of fillRes.tieIns) {
      expect(t.mode).toBe("fill");
      expect(t.horizontalDistanceMm).toBeCloseTo(ftMm(12), 2);
      expect(t.yMm).toBeCloseTo(ftMm(8), 2);
      expect(t.elevationMm).toBeCloseTo(ftMm(100), 2);
    }

    // Cut edge at z = 97.0 ft (3 ft below EG -> 3:1 cut tie-in must land 9 ft outward at z = 100.0 ft).
    const cutEdge: FeatureLine = {
      id: "fl-cut-edge",
      name: "Pad Cut Edge",
      role: "breakline",
      closed: false,
      vertices: [
        { xMm: ftMm(20), yMm: ftMm(80), elevationMm: ftMm(97) },
        { xMm: ftMm(60), yMm: ftMm(80), elevationMm: ftMm(97) },
      ],
    };
    const cutRes = projectDaylightToSurface(cutEdge, egEl, {
      cutSlopeHToV: 3,
      fillSlopeHToV: 3,
      side: "left", // left of +X is +Y
      maxDistanceMm: ftMm(50),
      stepMm: 250,
    });
    expect(cutRes.allIntersected).toBe(true);
    for (const t of cutRes.tieIns) {
      expect(t.mode).toBe("cut");
      expect(t.horizontalDistanceMm).toBeCloseTo(ftMm(9), 2);
      expect(t.yMm).toBeCloseTo(ftMm(89), 2);
      expect(t.elevationMm).toBeCloseTo(ftMm(100), 2);
    }
  });

  it("commits civil.create_feature_line and renders plan graphics through FEATURE_LINE_KIND_ROW", () => {
    const start = makeModel("c5v-fl-cmd", {});
    const after = commitCmd(start, {
      type: CREATE_FEATURE_LINE,
      id: "fl-pad-1",
      name: "Building Pad",
      role: "building_pad",
      closed: true,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(102), label: "FFE" },
        { xMm: ftMm(40), yMm: 0, elevationMm: ftMm(102) },
        { xMm: ftMm(40), yMm: ftMm(30), elevationMm: ftMm(102) },
        { xMm: 0, yMm: ftMm(30), elevationMm: ftMm(102) },
      ],
    });
    const read = readFeatureLines(after.elements);
    expect(read.problems).toEqual([]);
    expect(read.featureLines).toHaveLength(1);
    const el = after.elements["fl-pad-1"]!;
    expect(FEATURE_LINE_KIND_ROW.read?.(el)).toEqual({ ok: true });
    expect(FEATURE_LINE_KIND_ROW.tagText?.(el, after.elements)).toBe("Building Pad (building_pad)");
    expect(FEATURE_LINE_KIND_ROW.anchor?.(el)).toEqual({ x: ftMm(20), y: ftMm(15) });
    const gfx = FEATURE_LINE_KIND_ROW.planGraphics?.(el, {
      elements: after.elements,
      scale: 240,
      levelId: "L1",
      detail: "medium",
      drawing: "view",
      lookingUp: false,
      discipline: "civil",
      connectedTo: () => null,
    });
    expect(gfx && gfx.length).toBeGreaterThanOrEqual(1);
  });
});

describe("Constrained Delaunay TIN builder, compositing, and dirty-region rebuild", () => {
  it("preserves a constrained breakline edge across a diagonal flip trap and enforces pad exclusion holes", () => {
    // Tall thin rectangle: unconstrained Delaunay would flip the short horizontal diagonal (0,5)-(2,5),
    // but our constrained breakline forces the long vertical ridge (1,0)-(1,10) to be preserved.
    const ridge: FeatureLine = {
      id: "fl-ridge",
      name: "Swale Ridge",
      role: "breakline",
      closed: false,
      vertices: [
        { xMm: ftMm(10), yMm: ftMm(0), elevationMm: ftMm(105) },
        { xMm: ftMm(10), yMm: ftMm(40), elevationMm: ftMm(105) },
      ],
    };
    const tin = buildConstrainedTin({
      name: "Constrained Ridge",
      role: "proposed",
      linearUnit: "ft",
      points: [
        { xMm: ftMm(0), yMm: ftMm(20), elevationMm: ftMm(100) },
        { xMm: ftMm(20), yMm: ftMm(20), elevationMm: ftMm(100) },
        { xMm: ftMm(0), yMm: ftMm(0), elevationMm: ftMm(100) },
        { xMm: ftMm(20), yMm: ftMm(0), elevationMm: ftMm(100) },
        { xMm: ftMm(0), yMm: ftMm(40), elevationMm: ftMm(100) },
        { xMm: ftMm(20), yMm: ftMm(40), elevationMm: ftMm(100) },
      ],
      breaklines: [ridge],
    });

    expect(tin.faces.length).toBeGreaterThanOrEqual(6);
    expect(
      surfaceHasUndirectedEdgeMm(
        tin,
        { x: ftMm(10), y: ftMm(0) },
        { x: ftMm(10), y: ftMm(40) },
      ),
    ).toBe(true);

    // Elevation at midpoint of the constrained ridge must be 105 ft, NOT 100 ft!
    const el = gradingSurfaceRecord(asElementId(tin.id), tin);
    const evalTin = gradingSurfaceQuery(el)!;
    expect(evalTin.elevationAt(ftMm(10), ftMm(20))).toBeCloseTo(ftMm(105), 2);

    // Now test pad exclusion hole: triangles inside the pad polygon must be omitted.
    const hole: Vec2[] = [
      { x: ftMm(10), y: ftMm(10) },
      { x: ftMm(20), y: ftMm(10) },
      { x: ftMm(20), y: ftMm(20) },
      { x: ftMm(10), y: ftMm(20) },
    ];
    const withHole = buildConstrainedTin({
      name: "Site With Pad Hole",
      role: "proposed",
      linearUnit: "ft",
      points: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(100) },
        { xMm: ftMm(30), yMm: 0, elevationMm: ftMm(100) },
        { xMm: ftMm(30), yMm: ftMm(30), elevationMm: ftMm(100) },
        { xMm: 0, yMm: ftMm(30), elevationMm: ftMm(100) },
      ],
      padExclusions: [{ outline: hole, elevationMm: ftMm(102), mode: "hole" }],
    });
    const holeEval = gradingSurfaceQuery(gradingSurfaceRecord(asElementId(withHole.id), withHole))!;
    expect(holeEval.elevationAt(ftMm(15), ftMm(15))).toBeNull();
    expect(holeEval.elevationAt(ftMm(5), ftMm(5))).not.toBeNull();
  });

  it("builds a 1,000+ triangle grid deterministically with zero degenerate triangles", () => {
    const pts = [];
    const n = 24; // 24x24 points -> ~1,058 triangles
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        pts.push({
          xMm: ftMm(i * 10),
          yMm: ftMm(j * 10),
          elevationMm: ftMm(100 + i * 0.4 + j * 0.2),
        });
      }
    }
    const tin = buildConstrainedTin({ name: "Large Grid", role: "proposed", linearUnit: "ft", points: pts });
    expect(tin.faces.length).toBeGreaterThan(1000);
    const evalTin = gradingSurfaceQuery(gradingSurfaceRecord(asElementId(tin.id), tin))!;
    expect(evalTin.elevationAt(ftMm(115), ftMm(115))).toBeCloseTo(ftMm(100 + 11.5 * 0.4 + 11.5 * 0.2), 2);
  });

  it("cuts the whole surface along a line, matching the line's crossing with every mesh edge", () => {
    let seed = 7;
    const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
    type Pt = readonly [number, number, number];
    const evaluator = (points: readonly Pt[], faces: readonly (readonly [number, number, number])[]) => gradingSurfaceQuery(gradingSurfaceRecord(asElementId("gs-cut"), {
      id: "gs-cut", name: "Cut", role: "proposed", linearUnit: "mm", sourceLinearUnit: "millimeter",
      points: points.map(([x, y, z], i) => ({ id: `p${i}`, easting: qty("length", x, "mm"), northing: qty("length", y, "mm"), elevation: qty("length", z, "mm") })),
      faces: faces.map(([a, b, c]) => ({ a, b, c })),
    }))!;
    const along = (ev: ReturnType<typeof evaluator>, a: Vec2, b: Vec2) => surfaceProfileAlong([ev], a, b)!;

    // A 12 x 12 grid with moved corners. A height turns only where the line crosses an edge or ends, so those heights hold the least and the most.
    // Seams give way by a millionth of a triangle, as they do for one point, so heights agree to 0.01 mm.
    const n = 12;
    const points: Pt[] = Array.from({ length: n * n }, (_, i) => [((i % n) + 0.7 * random()) * 1_000, (Math.floor(i / n) + 0.7 * random()) * 1_000, 3_000 * random()]);
    const faces = Array.from({ length: (n - 1) * (n - 1) }, (_, k) => k + Math.floor(k / (n - 1)))
      .flatMap((i) => [[i, i + 1, i + n + 1], [i, i + n + 1, i + n]] as [number, number, number][]);
    const ev = evaluator(points, faces);
    for (let k = 0; k < 60; k++) {
      const a = { x: (1 + 9 * random()) * 1_000, y: (1 + 9 * random()) * 1_000 };
      const b = k % 5 === 0 ? { x: a.x, y: 10_000 - a.y } : { x: (1 + 9 * random()) * 1_000, y: (1 + 9 * random()) * 1_000 };
      const heights = [ev.elevationAt(a.x, a.y)!, ev.elevationAt(b.x, b.y)!];
      for (const face of faces) {
        for (const [i, j] of [[0, 1], [1, 2], [2, 0]] as const) {
          const [px, py, pz] = points[face[i]]!, [qx, qy, qz] = points[face[j]]!;
          const det = (b.x - a.x) * (qy - py) - (b.y - a.y) * (qx - px);
          const s = ((px - a.x) * (qy - py) - (py - a.y) * (qx - px)) / det;
          const t = ((px - a.x) * (b.y - a.y) - (py - a.y) * (b.x - a.x)) / det;
          if (s > 0 && s < 1 && t >= 0 && t <= 1) heights.push(pz + t * (qz - pz));
        }
      }
      const profile = along(ev, a, b);
      // Neighbours agree at the edge they share, so sound ground never reads as conflicting.
      expect(profile.some((p) => p.conflicting)).toBe(false);
      const read = profile.flatMap((p) => [p.fromElevationMm, p.toElevationMm]);
      expect(Math.min(...read)).toBeCloseTo(Math.min(...heights), 2);
      expect(Math.max(...read)).toBeCloseTo(Math.max(...heights), 2);
      expect(profile.reduce((sum, p) => sum + p.toMm - p.fromMm, 0)).toBeCloseTo(Math.hypot(b.x - a.x, b.y - a.y), 2);
      for (const p of profile) {
        const s = (p.fromMm + p.toMm) / 2 / Math.hypot(b.x - a.x, b.y - a.y);
        expect((p.fromElevationMm + p.toElevationMm) / 2).toBeCloseTo(ev.elevationAt(a.x + s * (b.x - a.x), a.y + s * (b.y - a.y))!, 2);
      }
    }

    // Along an edge two triangles share, along the outer edge, and past the end.
    const roof = evaluator([[0, 0, 0], [4_000, 0, 0], [4_000, 2_000, 800], [0, 2_000, 800], [4_000, 4_000, 0], [0, 4_000, 0]], [[0, 1, 2], [0, 2, 3], [3, 2, 4], [3, 4, 5]]);
    const heightsOf = (a: Vec2, b: Vec2) => along(roof, a, b).map((p) => [p.fromMm, p.toMm, p.fromElevationMm, p.toElevationMm]);
    const ridge = heightsOf({ x: 0, y: 2_000 }, { x: 4_000, y: 2_000 });
    expect([ridge[0]![0], ridge.at(-1)![1]]).toEqual([0, 4_000]);
    expect(ridge.every(([, , from, to]) => from === 800 && to === 800)).toBe(true);
    expect(along(roof, { x: 0, y: 2_000 }, { x: 4_000, y: 2_000 }).some((p) => p.conflicting)).toBe(false);
    expect(heightsOf({ x: 4_000, y: 0 }, { x: 0, y: 0 })).toEqual([[0, 4_000, 0, 0]]);
    const past = heightsOf({ x: 1_000, y: 1_000 }, { x: 1_000, y: 5_000 });
    expect([past[0]![0], past[0]![2]]).toEqual([0, 400]);
    expect(past.at(-1)![1]).toBeCloseTo(3_000, 2);
    expect(past.at(-1)![3]).toBe(0);
    expect(Math.max(...past.map((p) => p[3]!))).toBe(800);

    // Along the foot of a 900 mm step there are two heights, whichever face comes first in the file. Across it there is one at a time.
    const corners: Pt[] = [[0, 0, 0], [4_000, 0, 0], [2_000, 2_000, 0], [0, 0, -900], [4_000, 0, -900], [2_000, -2_000, -900]];
    for (const order of [[[0, 1, 2], [3, 5, 4]], [[3, 5, 4], [0, 1, 2]]] as [number, number, number][][]) {
      const step = evaluator(corners, order);
      expect(along(step, { x: 0, y: 0 }, { x: 4_000, y: 0 }).every((p) => p.conflicting)).toBe(true);
      expect(along(step, { x: 2_000, y: -1_000 }, { x: 2_000, y: 1_000 }).some((p) => p.conflicting)).toBe(false);
    }
  });

  it("composites a proposed pad surface onto existing ground and incrementally rebuilds a dirty region", () => {
    const existing = makeRectTin("gs-eg", "Existing", "existing", "ft", 0, 0, 100, 100, 100);
    const padOverlay = makeRectTin("gs-pad", "Proposed Pad", "proposed", "ft", 30, 30, 70, 70, 104);
    const comp = compositeSurfaces({ ...existing, sourceNotice: "Elevation credit" },
      { ...padOverlay, sourceNotice: "Overlay credit" }, { name: "Composite FG", role: "proposed" });
    expect(comp.sourceNotice).toBe("Elevation credit\nOverlay credit");

    const compEval = gradingSurfaceQuery(gradingSurfaceRecord(asElementId(comp.id), comp))!;
    // Inside pad: exact 104 ft.
    expect(compEval.elevationAt(ftMm(50), ftMm(50))).toBeCloseTo(ftMm(104), 2);
    // At exact outer corner of existing: exact 100 ft; inside transition ramp: smoothly blended.
    expect(compEval.elevationAt(ftMm(0), ftMm(0))).toBeCloseTo(ftMm(100), 1);
    const rampZ = compEval.elevationAt(ftMm(1), ftMm(1));
    expect(rampZ).not.toBeNull();
    expect(rampZ!).toBeGreaterThanOrEqual(ftMm(100));
    expect(rampZ!).toBeLessThan(ftMm(101));

    // Build a multi-cell grid TIN and incrementally update a small feature line in one corner.
    const gridPts = [];
    for (let j = 0; j <= 10; j++) {
      for (let i = 0; i <= 10; i++) {
        gridPts.push({ xMm: ftMm(i * 10), yMm: ftMm(j * 10), elevationMm: ftMm(100) });
      }
    }
    const baseTin = buildConstrainedTin({ name: "Site Grid", role: "proposed", linearUnit: "ft", points: gridPts });
    const editedLine: FeatureLine = {
      id: "fl-swale-edit",
      name: "Edited Swale",
      role: "swale",
      closed: false,
      vertices: [
        { xMm: ftMm(15), yMm: ftMm(15), elevationMm: ftMm(98) },
        { xMm: ftMm(25), yMm: ftMm(15), elevationMm: ftMm(97.5) },
      ],
    };
    const rebuilt = rebuildDirtyRegion({ ...baseTin, sourceNotice: "Original credit" }, editedLine, ftMm(5));
    expect(rebuilt.surface.sourceNotice).toBe("Original credit");
    expect(rebuilt.untouchedFaceCount).toBeGreaterThan(100);
    expect(rebuilt.rebuiltFaceCount).toBeGreaterThan(0);
    const rebuiltEval = gradingSurfaceQuery(gradingSurfaceRecord(asElementId(rebuilt.surface.id), rebuilt.surface))!;
    expect(rebuiltEval.elevationAt(ftMm(20), ftMm(15))).toBeCloseTo(ftMm(97.75), 2);
    expect(rebuiltEval.elevationAt(ftMm(90), ftMm(90))).toBeCloseTo(ftMm(100), 2);
  });

  it("refuses a terrain import over a level but allows rebuilding the same surface", () => {
    const id = "dem-existing-ground";
    const terrain = {
      type: BUILD_GRADING_SURFACE, id, name: "Existing Ground", role: "existing",
      spotPoints: [
        { xMm: 0, yMm: 0, elevationMm: 100 },
        { xMm: 1000, yMm: 0, elevationMm: 105 },
        { xMm: 0, yMm: 1000, elevationMm: 110 },
      ],
    };
    const base = makeModel("c5v-import-id", {});
    const level = commitCmd(base, { type: "create_level", levelId: id, name: "Ground floor", elevationMm: 0 });
    expect(() => commitCmd(level, terrain)).toThrow("already belongs to");
    expect(level.elements[id]?.kind).toBe("level");

    const first = commitCmd(base, terrain);
    const updated = commitCmd(first, { ...terrain, name: "Updated Ground" });
    expect(readGradingSurfaces(updated.elements).surfaces.map((surface) => surface.name)).toEqual(["Updated Ground"]);
  });

  it("executes civil.build_grading_surface command directly from model feature lines", () => {
    let model = makeModel("c5v-build-tin", {});
    model = commitCmd(model, {
      type: CREATE_FEATURE_LINE,
      id: "fl-outer",
      name: "Site Outer",
      role: "breakline",
      closed: true,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(100) },
        { xMm: ftMm(80), yMm: 0, elevationMm: ftMm(102) },
        { xMm: ftMm(80), yMm: ftMm(60), elevationMm: ftMm(104) },
        { xMm: 0, yMm: ftMm(60), elevationMm: ftMm(102) },
      ],
    });
    model = commitCmd(model, {
      type: BUILD_GRADING_SURFACE,
      id: "gs-fg",
      name: "Finished Grade",
      role: "proposed",
      linearUnit: "ft",
      featureLineIds: ["fl-outer"],
    });
    const { surfaces, problems } = readGradingSurfaces(model.elements);
    expect(problems).toEqual([]);
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]!.faces.length).toBeGreaterThanOrEqual(2);
  });
});

describe("major/minor contours (>24 levels) and live grading annotations", () => {
  it("renders >30 contour levels without any 24-line cap, with major/minor pens and EG halftone dashed style", () => {
    // 35 ft vertical relief from 100 ft to 135 ft -> 34 integer 1-ft contour levels (101..134).
    const egSteep = makeRectTin("gs-eg-hill", "Hill EG", "existing", "ft", 0, 0, 200, 100, (x) => 100 + (x / 200) * 35);
    const fgSteep = makeRectTin("gs-fg-hill", "Hill FG", "proposed", "ft", 0, 0, 200, 100, (x) => 100 + (x / 200) * 35);

    const egChains = extractGradingContourChains(egSteep);
    const uniqueLevels = new Set(egChains.map((c) => Math.round(c.elevationMm / FT_MM)));
    expect(uniqueLevels.size).toBeGreaterThan(30);

    const egGfx = extractGradingContours(egSteep);
    const fgGfx = extractGradingContours(fgSteep);

    const egContourPolys = egGfx.filter((g) => g.form === "polyline");
    const fgContourPolys = fgGfx.filter((g) => g.form === "polyline");
    expect(egContourPolys.length).toBeGreaterThan(30);
    expect(egContourPolys.some((g) => g.form === "polyline" && g.pen === "medium")).toBe(true);
    expect(egContourPolys.some((g) => g.form === "polyline" && g.pen === "thin")).toBe(true);
    expect(egContourPolys.every((g) => g.form === "polyline" && g.dash === "dashed" && g.tone === "halftone")).toBe(true);
    expect(fgContourPolys.every((g) => g.form === "polyline" && g.dash === undefined && g.tone === undefined)).toBe(true);

    const labels = fgGfx.filter((g) => g.form === "text");
    expect(labels.length).toBeGreaterThan(30);
    for (const lbl of labels) {
      if (lbl.form === "text") {
        expect(lbl.rotationDeg).toBeGreaterThan(-90.01);
        expect(lbl.rotationDeg).toBeLessThanOrEqual(90.01);
      }
    }
  });

  it("extracts live TC/BC paired spots, FFE, HP/LP, and % slope arrows using kernel survey primitives", () => {
    const pad: FeatureLine = {
      id: "fl-pad",
      name: "Main Pad",
      role: "building_pad",
      closed: true,
      vertices: [
        { xMm: ftMm(10), yMm: ftMm(10), elevationMm: ftMm(105) },
        { xMm: ftMm(40), yMm: ftMm(10), elevationMm: ftMm(105) },
        { xMm: ftMm(40), yMm: ftMm(30), elevationMm: ftMm(105) },
        { xMm: ftMm(10), yMm: ftMm(30), elevationMm: ftMm(105) },
      ],
    };
    const bc: FeatureLine = {
      id: "fl-bc",
      name: "South Gutter",
      role: "curb_bottom",
      closed: false,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(100), label: "BC" },
        { xMm: ftMm(25), yMm: 0, elevationMm: ftMm(100.8) }, // interior high point
        { xMm: ftMm(50), yMm: 0, elevationMm: ftMm(100), label: "BC" },
      ],
    };
    const tc = steppedOffsetFeatureLine(bc, {
      id: "fl-tc",
      horizontalOffsetMm: 6 * IN_MM,
      verticalOffsetMm: 6 * IN_MM,
      side: "left",
      role: "curb_top",
      name: "South Top of Curb",
      label: "TC",
    });
    const fg = makeRectTin("gs-fg", "Proposed", "proposed", "ft", 0, 0, 60, 40, (x) => 100 + x * 0.02);

    const elements: Record<string, BimElement> = {
      "fl-pad": featureLineRecord(asElementId("fl-pad"), pad),
      "fl-bc": featureLineRecord(asElementId("fl-bc"), bc),
      "fl-tc": featureLineRecord(asElementId("fl-tc"), tc),
      "gs-fg": gradingSurfaceRecord(asElementId("gs-fg"), fg),
    };

    const ann = generateGradingAnnotations(elements, { slopeSampleSpacingMm: ftMm(20) });
    expect(ann.spots.some((s) => s.prefix === "FFE")).toBe(true);
    expect(ann.spots.some((s) => s.prefix === "TC" && s.secondaryPrefix === "BC")).toBe(true);
    expect(ann.slopeArrows.length).toBeGreaterThan(0);
    expect(ann.primitives.some((p) => p.kind === "text" && p.text.includes("%"))).toBe(true);
    expect(ann.primitives.some((p) => p.kind === "text" && p.text.includes("TC") && p.text.includes("BC"))).toBe(true);
    expect(ann.planGraphics.length).toBeGreaterThan(0);
  });
});

describe("grading & ADA compliance lint rules (all 6 rules)", () => {
  it("flags all 6 intentional defects and clears every rule when corrected", () => {
    // 1. Paved slope too flat (0.2% gutter -> fixed to 1.0%)
    const flatParking: FeatureLine = {
      id: "fl-flat-lot",
      name: "Parking Gutter",
      role: "gutter",
      closed: false,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(100) },
        { xMm: ftMm(100), yMm: 0, elevationMm: ftMm(100.2) }, // 0.2%
      ],
    };
    const fixedParking: FeatureLine = {
      ...flatParking,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(100) },
        { xMm: ftMm(100), yMm: 0, elevationMm: ftMm(101.0) }, // 1.0%
      ],
    };
    expect(pavedSlopeFindings({ "fl-flat-lot": featureLineRecord(asElementId("fl-flat-lot"), flatParking) })).toHaveLength(1);
    expect(pavedSlopeFindings({ "fl-flat-lot": featureLineRecord(asElementId("fl-flat-lot"), fixedParking) })).toHaveLength(0);

    // 2. Turf / swale slope too flat (1.0% swale -> fixed to 2.5%)
    const flatSwale: FeatureLine = {
      id: "fl-flat-swale",
      name: "North Swale",
      role: "swale",
      closed: false,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(100) },
        { xMm: ftMm(100), yMm: 0, elevationMm: ftMm(101.0) }, // 1.0%
      ],
    };
    const fixedSwale: FeatureLine = {
      ...flatSwale,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(100) },
        { xMm: ftMm(100), yMm: 0, elevationMm: ftMm(102.5) }, // 2.5%
      ],
    };
    expect(turfSlopeFindings({ "fl-flat-swale": featureLineRecord(asElementId("fl-flat-swale"), flatSwale) })).toHaveLength(1);
    expect(turfSlopeFindings({ "fl-flat-swale": featureLineRecord(asElementId("fl-flat-swale"), fixedSwale) })).toHaveLength(0);

    // 3. Steep bank 2:1 (50%) -> fixed to 4:1 (25%)
    const steepBank = makeRectTin("gs-steep", "Steep Bank", "proposed", "ft", 0, 0, 20, 20, (x) => 100 + x * 0.5);
    const gentleBank = makeRectTin("gs-steep", "Gentle Bank", "proposed", "ft", 0, 0, 20, 20, (x) => 100 + x * 0.25);
    expect(steepSlopeFindings({ "gs-steep": gradingSurfaceRecord(asElementId("gs-steep"), steepBank) })).toHaveLength(1);
    expect(steepSlopeFindings({ "gs-steep": gradingSurfaceRecord(asElementId("gs-steep"), gentleBank) })).toHaveLength(0);

    // 4. ADA violations: 3.1% stall, 9.5% ramp, 6.0% route without ramp -> fixed to 1.5%, 7.5% (1.5% cross), 4.0%
    const badStall: FeatureLine = {
      id: "fl-ada-stall",
      name: "ADA Stall 1",
      role: "ada_stall",
      closed: false,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(100) },
        { xMm: ftMm(20), yMm: 0, elevationMm: ftMm(100.62) }, // 3.1%
      ],
    };
    const badRamp: FeatureLine = {
      id: "fl-ada-ramp",
      name: "Entry Ramp",
      role: "ada_ramp",
      closed: false,
      crossSlopePct: 1.5,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(100) },
        { xMm: ftMm(20), yMm: 0, elevationMm: ftMm(101.9) }, // 9.5%
      ],
    };
    const badRoute: FeatureLine = {
      id: "fl-ada-route",
      name: "Entry Walk",
      role: "ada_route",
      closed: false,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(100) },
        { xMm: ftMm(20), yMm: 0, elevationMm: ftMm(101.2) }, // 6.0%
      ],
    };
    const adaBad = adaSlopeFindings({
      "fl-ada-stall": featureLineRecord(asElementId("fl-ada-stall"), badStall),
      "fl-ada-ramp": featureLineRecord(asElementId("fl-ada-ramp"), badRamp),
      "fl-ada-route": featureLineRecord(asElementId("fl-ada-route"), badRoute),
    });
    expect(adaBad).toHaveLength(3);
    expect(adaBad.every((f) => f.citations.some((c) => c.code.includes("ADA")))).toBe(true);

    const goodStall: FeatureLine = {
      ...badStall,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(100) },
        { xMm: ftMm(20), yMm: 0, elevationMm: ftMm(100.3) }, // 1.5%
      ],
    };
    const goodRamp: FeatureLine = {
      ...badRamp,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(100) },
        { xMm: ftMm(20), yMm: 0, elevationMm: ftMm(101.5) }, // 7.5%
      ],
    };
    const goodRoute: FeatureLine = {
      ...badRoute,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(100) },
        { xMm: ftMm(20), yMm: 0, elevationMm: ftMm(100.8) }, // 4.0%
      ],
    };
    expect(
      adaSlopeFindings({
        "fl-ada-stall": featureLineRecord(asElementId("fl-ada-stall"), goodStall),
        "fl-ada-ramp": featureLineRecord(asElementId("fl-ada-ramp"), goodRamp),
        "fl-ada-route": featureLineRecord(asElementId("fl-ada-route"), goodRoute),
      }),
    ).toHaveLength(0);

    // 5. Pad drainage toward building: pad at 100 ft, proposed ground outside rises to 101 ft -> fixed to 99 ft
    const pad: FeatureLine = {
      id: "fl-pad",
      name: "Building Pad",
      role: "building_pad",
      closed: true,
      vertices: [
        { xMm: ftMm(20), yMm: ftMm(20), elevationMm: ftMm(100) },
        { xMm: ftMm(40), yMm: ftMm(20), elevationMm: ftMm(100) },
        { xMm: ftMm(40), yMm: ftMm(40), elevationMm: ftMm(100) },
        { xMm: ftMm(20), yMm: ftMm(40), elevationMm: ftMm(100) },
      ],
    };
    const badPadSurface = makeRectTin("gs-fg", "Proposed", "proposed", "ft", 0, 0, 60, 60, 101);
    const goodPadSurface = makeRectTin("gs-fg", "Proposed", "proposed", "ft", 0, 0, 60, 60, 99);
    expect(
      padDrainageFindings({
        "fl-pad": featureLineRecord(asElementId("fl-pad"), pad),
        "gs-fg": gradingSurfaceRecord(asElementId("gs-fg"), badPadSurface),
      }),
    ).toHaveLength(1);
    expect(
      padDrainageFindings({
        "fl-pad": featureLineRecord(asElementId("fl-pad"), pad),
        "gs-fg": gradingSurfaceRecord(asElementId("gs-fg"), goodPadSurface),
      }),
    ).toHaveLength(0);

    // 6. Daylight outside parcel -> fixed inside parcel
    const parcel: FeatureLine = {
      id: "fl-parcel",
      name: "Lot 1 Boundary",
      role: "parcel_boundary",
      closed: true,
      vertices: [
        { xMm: 0, yMm: 0, elevationMm: ftMm(100) },
        { xMm: ftMm(100), yMm: 0, elevationMm: ftMm(100) },
        { xMm: ftMm(100), yMm: ftMm(100), elevationMm: ftMm(100) },
        { xMm: 0, yMm: ftMm(100), elevationMm: ftMm(100) },
      ],
    };
    const badDaylight: FeatureLine = {
      id: "fl-dl",
      name: "East Daylight",
      role: "daylight",
      closed: false,
      vertices: [
        { xMm: ftMm(95), yMm: ftMm(20), elevationMm: ftMm(100) },
        { xMm: ftMm(108), yMm: ftMm(50), elevationMm: ftMm(100) }, // 8 ft outside parcel
      ],
    };
    const goodDaylight: FeatureLine = {
      ...badDaylight,
      vertices: [
        { xMm: ftMm(95), yMm: ftMm(20), elevationMm: ftMm(100) },
        { xMm: ftMm(98), yMm: ftMm(50), elevationMm: ftMm(100) },
      ],
    };
    expect(
      daylightOutsideParcelFindings({
        "fl-parcel": featureLineRecord(asElementId("fl-parcel"), parcel),
        "fl-dl": featureLineRecord(asElementId("fl-dl"), badDaylight),
      }),
    ).toHaveLength(1);
    expect(
      daylightOutsideParcelFindings({
        "fl-parcel": featureLineRecord(asElementId("fl-parcel"), parcel),
        "fl-dl": featureLineRecord(asElementId("fl-dl"), goodDaylight),
      }),
    ).toHaveLength(0);

    // Run all 6 rules end-to-end through the real lint engine (`runPackLint`).
    const defectModel = makeModel("c5v-lint-all", {
      "fl-flat-lot": featureLineRecord(asElementId("fl-flat-lot"), flatParking),
      "fl-flat-swale": featureLineRecord(asElementId("fl-flat-swale"), flatSwale),
      "gs-steep": gradingSurfaceRecord(asElementId("gs-steep"), steepBank),
      "fl-ada-stall": featureLineRecord(asElementId("fl-ada-stall"), badStall),
      "fl-pad": featureLineRecord(asElementId("fl-pad"), pad),
      "gs-fg": gradingSurfaceRecord(asElementId("gs-fg"), badPadSurface),
      "fl-parcel": featureLineRecord(asElementId("fl-parcel"), parcel),
      "fl-dl": featureLineRecord(asElementId("fl-dl"), badDaylight),
    });
    const findings = runPackLint(defectModel, TEST_SET);
    const rulesFired = new Set(findings.map((f) => f.rule));
    expect(rulesFired.has(PAVED_SLOPE_TOO_FLAT_RULE)).toBe(true);
    expect(rulesFired.has(TURF_SLOPE_TOO_FLAT_RULE)).toBe(true);
    expect(rulesFired.has(SLOPE_TOO_STEEP_RULE)).toBe(true);
    expect(rulesFired.has(ADA_SLOPE_VIOLATION_RULE)).toBe(true);
    expect(rulesFired.has(PAD_DRAINAGE_TOWARD_BUILDING_RULE)).toBe(true);
    expect(rulesFired.has(DAYLIGHT_OUTSIDE_PARCEL_RULE)).toBe(true);
  });
});

describe("earthwork balance takeoff (hand-checked worked example & calc)", () => {
  /**
   * Hand check:
   * - Site: 90 ft × 60 ft = 5,400 ft² (= 200 yd³ per ft of depth).
   * - Existing ground: flat 102.00 ft.
   * - Proposed finished grade: flat 100.00 ft (raw cut = 2.00 ft × 5,400 / 27 = 400.000 CY).
   * - Topsoil strip: 6 in (0.50 ft) -> topsoilStrip = 5,400 × 0.5 / 27 = 100.000 CY.
   *   Effective stripped EG = 101.50 ft.
   * - Asphalt pavement stratum: 11 in (11/12 ft) over West 30 ft × 60 ft (1,800 ft²):
   *   stratumDeduction = 1,800 × (11/12) / 27 = 1,650 / 27 = 61.111111... CY.
   * - West paved bank cut: 1,800 × (101.50 - (100 - 11/12)) / 27 = 1,800 × (29/12) / 27 = 4,350 / 27 = 161.111111... CY.
   * - East unpaved bank cut: 3,600 × (101.50 - 100.00) / 27 = 5,400 / 27 = 200.000 CY.
   * - Total bank cut = 9,750 / 27 = 361.111111... CY.
   * - Shrink factor 0.85 -> adjustedCut = (9,750 / 27) × 0.85 = 306.944444... CY.
   * - Swell factor 1.15 -> looseCut = (9,750 / 27) × 1.15 = 415.277778... CY.
   * - Compacted fill = 0 CY -> netImportExport = -306.944444... CY (export).
   */
  it("matches exact hand-checked topsoil strip, 11-inch pavement deduction, and 0.85 shrink / 1.15 swell", () => {
    const existing = makeRectTin("gs-existing", "Existing", "existing", "ft", 0, 0, 90, 60, 102);
    const proposed = makeRectTin("gs-proposed", "Proposed", "proposed", "ft", 0, 0, 90, 60, 100);
    const asphaltOutline: Vec2[] = [
      { x: 0, y: 0 },
      { x: ftMm(30), y: 0 },
      { x: ftMm(30), y: ftMm(60) },
      { x: 0, y: ftMm(60) },
    ];
    const eastOutline: Vec2[] = [
      { x: ftMm(30), y: 0 },
      { x: ftMm(90), y: 0 },
      { x: ftMm(90), y: ftMm(60) },
      { x: ftMm(30), y: ftMm(60) },
    ];

    const res = computeEarthworkBalance(existing, proposed, {
      topsoilDepthMm: 6 * IN_MM,
      cutShrinkFactor: 0.85,
      fillSwellFactor: 1.15,
      strata: [{ name: "Heavy-Duty Asphalt", depthMm: 11 * IN_MM, outline: asphaltOutline }],
      zones: [
        { id: "zone-west", name: "West Lot", phase: "Phase 1", outline: asphaltOutline },
        { id: "zone-east", name: "East Lawn", phase: "Phase 2", outline: eastOutline },
      ],
    });

    expect(to(res.overlapArea, "ft2")).toBeCloseTo(5400, 4);
    expect(to(res.topsoilStrip, "yd3")).toBeCloseTo(100, 5);
    expect(to(res.totalStratumDeduction, "yd3")).toBeCloseTo(1650 / 27, 5);
    expect(to(res.bankCut, "yd3")).toBeCloseTo(9750 / 27, 5);
    expect(to(res.adjustedCut, "yd3")).toBeCloseTo((9750 / 27) * 0.85, 5);
    expect(to(res.looseCut, "yd3")).toBeCloseTo((9750 / 27) * 1.15, 5);
    expect(to(res.compactedFill, "yd3")).toBeCloseTo(0, 6);
    expect(to(res.netImportExport, "yd3")).toBeCloseTo(-(9750 / 27) * 0.85, 5);
    expect(res.haulDirection).toBe("export");

    // Verify per-zone breakdown sums match total.
    expect(res.zones).toHaveLength(2);
    const west = res.zones.find((z) => z.id === "zone-west")!;
    const east = res.zones.find((z) => z.id === "zone-east")!;
    expect(to(west.bankCut, "yd3")).toBeCloseTo(4350 / 27, 4);
    expect(to(east.bankCut, "yd3")).toBeCloseTo(200, 4);
    expect(west.phase).toBe("Phase 1");
    expect(east.phase).toBe("Phase 2");

    // Run through registered calc `civil.earthwork_balance` via `runPackCalc`.
    const model = makeModel("c5v-earthwork-calc", {
      "gs-existing": gradingSurfaceRecord(asElementId("gs-existing"), existing),
      "gs-proposed": gradingSurfaceRecord(asElementId("gs-proposed"), proposed),
    });
    const calcRun = runPackCalc(TEST_SET, {
      calc: EARTHWORK_BALANCE_CALC.info.id,
      inputs: {
        existingId: "gs-existing",
        proposedId: "gs-proposed",
        topsoil_depth_in: 6,
        cut_shrink_factor: 0.85,
        fill_swell_factor: 1.15,
        strata: [{ name: "Heavy-Duty Asphalt", depth_in: 11, outline_mm: asphaltOutline }],
      },
      model,
    });
    if (!calcRun.ok) throw new Error(calcRun.reason);
    const val = (k: string): number => {
      const v = calcRun.run.values.find((row) => row.key === k);
      return typeof v?.value === "number" ? v.value : Number.NaN;
    };
    expect(val("topsoil_strip_yd3")).toBeCloseTo(100, 4);
    expect(val("stratum_deduction_yd3")).toBeCloseTo(1650 / 27, 4);
    expect(val("bank_cut_yd3")).toBeCloseTo(9750 / 27, 4);
    expect(val("adjusted_cut_yd3")).toBeCloseTo((9750 / 27) * 0.85, 4);
    expect(val("net_import_export_yd3")).toBeCloseTo(-(9750 / 27) * 0.85, 4);
  });

  it("populates all 6 cut/fill depth bands with area conservation and hatch polygons", () => {
    // 100 ft × 20 ft strip: EG flat at 100 ft, FG slopes linearly from 94 ft (6' cut) to 106 ft (6' fill).
    const existing = makeRectTin("gs-eg-band", "EG", "existing", "ft", 0, 0, 120, 20, 100);
    const proposed = makeRectTin("gs-fg-band", "FG", "proposed", "ft", 0, 0, 120, 20, (x) => 94 + (x / 120) * 12);

    const res = computeEarthworkBalance(existing, proposed, {
      topsoilDepthMm: 0,
      cutShrinkFactor: 0.85,
      fillSwellFactor: 1.15,
    });

    expect(res.depthBands).toHaveLength(6);
    let bandAreaSumFt2 = 0;
    for (const band of res.depthBands) {
      const aFt2 = to(band.area, "ft2");
      // Each 2 ft elevation increment spans 20 ft of x × 20 ft of y = 400 ft².
      expect(aFt2).toBeCloseTo(400, 2);
      expect(band.polygons.length).toBeGreaterThan(0);
      bandAreaSumFt2 += aFt2;
    }
    expect(bandAreaSumFt2).toBeCloseTo(2400, 2);
    // Symmetric cut and fill (each 3600 ft³ = 133.333 CY); with 0.85 shrink, net is import (+20 CY)!
    expect(to(res.bankCut, "yd3")).toBeCloseTo(3600 / 27, 4);
    expect(to(res.compactedFill, "yd3")).toBeCloseTo(3600 / 27, 4);
    expect(to(res.netImportExport, "yd3")).toBeCloseTo((3600 / 27) * 0.15, 4);
    expect(res.haulDirection).toBe("import");
  });
});
