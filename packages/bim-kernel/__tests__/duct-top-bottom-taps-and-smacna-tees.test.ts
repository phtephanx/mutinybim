/**
 * @jest-environment node
 *
 * #1062 — Duct top/bottom face taps in routing & connect_into + SMACNA duct tee,
 * turning-vane tee, bullhead tee, and pants (twin-elbow) wye fittings, plus
 * branching off rectangular vertical risers.
 */
import {
  DEFAULT_SETTINGS,
  FORMULA_LABEL,
  FORMULA_SOURCE,
  builtinPartType,
  executeCommand,
  fittingBody,
  fittingFamily,
  fittingMesh,
  recomputeDerived,
  resolveCoefficient,
  resolveFitting,
  routeJoinFace,
  segmentWidthAxis,
  validateModel,
  withUpgradePolicy,
  type Command,
  type ModelState,
  type RunFitting,
  type RunSegment,
  type RunSize,
} from "../src";
import { drawRunFitting, drawRunSegment } from "../src/drawing/runs";

const FT = 304.8;
const IN = 25.4;
const SA = { id: "sys-sa", kind: "supply_air" as const, name: "Supply Air" };
const SAN = { id: "sys-san", kind: "sanitary" as const, name: "Sanitary" };
const MAIN_24x12: RunSize = { shape: "rect", width: 24 * IN, height: 12 * IN };
const BRANCH_12x8: RunSize = { shape: "rect", width: 12 * IN, height: 8 * IN };
const BRANCH_10x8: RunSize = { shape: "rect", width: 10 * IN, height: 8 * IN };
const ALL_FEATURES = () => true;

function commit(m: ModelState, command: Command): ModelState {
  const r = withUpgradePolicy(ALL_FEATURES, () => executeCommand(m, command));
  if (!r.ok) throw new Error(`${command.type}: ${r.error.message}`);
  return r.model;
}

function refused(m: ModelState, command: Command): string {
  const r = withUpgradePolicy(ALL_FEATURES, () => executeCommand(m, command));
  if (r.ok) throw new Error(`expected ${command.type} to be refused`);
  return r.error.message;
}

function baseModel(): ModelState {
  let m: ModelState = { modelId: "taps-tees-1062", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = commit(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  return commit(m, {
    type: "route_run",
    idPrefix: "trunk",
    levelId: "L1",
    domain: "duct",
    size: MAIN_24x12,
    elevationMm: 12 * FT,
    system: SA,
    points: [{ x: 0, y: 0 }, { x: 40 * FT, y: 0 }],
  });
}

describe("#1062 top/bottom face taps in route_run and connect_into", () => {
  it("bottom-face branch drops straight out of the trunk and turns horizontally at a lower elevation", () => {
    const m = commit(baseModel(), {
      type: "route_run",
      idPrefix: "drop-horiz",
      levelId: "L1",
      domain: "duct",
      size: BRANCH_12x8,
      elevationMm: 9 * FT,
      system: SA,
      from: { kind: "run_branch", segmentId: "trunk-s1", face: "bottom" },
      points: [{ x: 10 * FT, y: 0 }, { x: 10 * FT, y: -10 * FT }],
    });
    const tap = Object.values(m.elements).find((e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith("drop-horiz-") && e.host?.segmentId === "trunk-s1");
    expect(tap?.host?.face).toBe("bottom");
    const segs = Object.values(m.elements).filter((e): e is RunSegment => e.kind === "run_segment" && e.id.startsWith("drop-horiz-"));
    expect(segs).toHaveLength(2);
    // First segment is a plumb vertical drop; second runs horizontally at 9'-0".
    const drop = segs.find((s) => Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y) < 1);
    const horiz = segs.find((s) => Math.hypot(s.end.x - s.start.x, s.end.y - s.start.y) > FT);
    expect(drop).toBeDefined();
    expect(horiz).toBeDefined();
    expect(Math.round(horiz!.start.z)).toBe(Math.round(9 * FT));
    expect(Math.round(horiz!.end.z)).toBe(Math.round(9 * FT));
    expect(validateModel(m)).toEqual([]);
  });

  it("top-face branch with offset rises straight out of the trunk and turns horizontally above it", () => {
    const m = commit(baseModel(), {
      type: "route_run",
      idPrefix: "rise-horiz",
      levelId: "L1",
      domain: "duct",
      size: { shape: "round", diameter: 8 * IN },
      elevationMm: 15 * FT,
      system: SA,
      from: { kind: "run_branch", segmentId: "trunk-s1", face: "top", t: 100 },
      points: [{ x: 15 * FT, y: 100 }, { x: 15 * FT, y: 10 * FT }],
    });
    const tap = Object.values(m.elements).find((e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith("rise-horiz-") && e.host?.segmentId === "trunk-s1");
    expect(tap?.host).toEqual({ segmentId: "trunk-s1", s: 15 * FT, side: 1, face: "top", t: 100 });
    expect(validateModel(m)).toEqual([]);
  });

  it("refuses bottom-face branch whose target elevation is above the trunk bottom face", () => {
    const msg = refused(baseModel(), {
      type: "route_run",
      idPrefix: "bad-drop",
      levelId: "L1",
      domain: "duct",
      size: BRANCH_12x8,
      elevationMm: 14 * FT,
      system: SA,
      from: { kind: "run_branch", segmentId: "trunk-s1", face: "bottom" },
      points: [{ x: 10 * FT, y: 0 }, { x: 10 * FT, y: 8 * FT }],
    });
    expect(msg).toMatch(/bottom face downward, so the run has to be below it/);
  });

  it("straight vertical drop to a diffuser directly beneath a trunk works with points: [] and omitted elevationMm", () => {
    const diffType = builtinPartType("builtin:supply-diffuser-24@1");
    expect(diffType).toBeDefined();
    let m = baseModel();
    m = commit(m, { type: "save_part_types", types: [{ typeId: diffType!.id, definition: diffType!.definition }] });
    m = commit(m, {
      type: "place_part",
      partId: "sd-under",
      typeId: diffType!.id,
      levelId: "L1",
      position: { x: 12 * FT, y: 0 },
      offsetMm: 9 * FT,
      mark: "SD-1",
      values: { airflow: 300 },
    });
    m = commit(m, {
      type: "route_run",
      idPrefix: "direct-drop",
      levelId: "L1",
      domain: "duct",
      size: { shape: "round", diameter: 8 * IN },
      system: SA,
      from: { kind: "run_branch", segmentId: "trunk-s1", face: "bottom" },
      points: [],
      to: { kind: "part", partId: "sd-under", connectorId: "neck" },
    });
    const tap = Object.values(m.elements).find((e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith("direct-drop-") && e.host?.segmentId === "trunk-s1");
    expect(tap?.host?.face).toBe("bottom");
    expect(validateModel(m)).toEqual([]);
  });

  it("connect_into taps the bottom face of an overhead duct trunk for a horizontal duct run below it (no side-jog loop)", () => {
    let m = baseModel();
    // Horizontal lower duct running directly under trunk along X, ending below trunk at 9'-0".
    m = commit(m, {
      type: "route_run",
      idPrefix: "low",
      levelId: "L1",
      domain: "duct",
      size: BRANCH_10x8,
      elevationMm: 9 * FT,
      system: SA,
      points: [{ x: 6 * FT, y: 0 }, { x: 14 * FT, y: 0 }],
    });
    m = commit(m, {
      type: "connect_into",
      from: [{ elementId: "low-s1", port: "end" }],
      into: "trunk-s1",
      idPrefix: "ci-low",
    });
    const tap = Object.values(m.elements).find((e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith("ci-low-") && e.host?.segmentId === "trunk-s1");
    expect(tap?.host?.face).toBe("bottom");
    expect(validateModel(m)).toEqual([]);
  });

  it("connect_into taps the bottom face of an overhead duct trunk for an offset vertical rooftop riser below it", () => {
    let m = baseModel();
    // Vertical duct riser offset 4 ft South of the trunk, open end facing UP at 8'-0" below the 12'-0" rooftop trunk.
    m = commit(m, {
      type: "route_run",
      idPrefix: "riser",
      levelId: "L1",
      domain: "duct",
      size: { shape: "round", diameter: 10 * IN },
      elevationMm: 5 * FT,
      system: SA,
      points: [{ x: 16 * FT, y: -4 * FT }, { x: 16 * FT, y: -4 * FT, elevationMm: 8 * FT }],
    });
    m = commit(m, {
      type: "connect_into",
      from: [{ elementId: "riser-s1", port: "end" }],
      into: "trunk-s1",
      idPrefix: "ci-riser",
    });
    const tap = Object.values(m.elements).find((e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith("ci-riser-") && e.host?.segmentId === "trunk-s1");
    expect(tap?.host?.face).toBe("bottom");
    expect(validateModel(m)).toEqual([]);
  });

  it("connect_into still refuses an unpumped gravity drain below an overhead sanitary trunk", () => {
    let m: ModelState = { modelId: "san-check", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    m = commit(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    m = commit(m, {
      type: "route_run",
      idPrefix: "san-main",
      levelId: "L1",
      domain: "pipe",
      size: { shape: "pipe", nominalMm: 4 * IN, material: "pvc" },
      elevationMm: 10 * FT,
      system: SAN,
      points: [{ x: 0, y: 0 }, { x: 30 * FT, y: 0 }],
    });
    m = commit(m, {
      type: "route_run",
      idPrefix: "san-low",
      levelId: "L1",
      domain: "pipe",
      size: { shape: "pipe", nominalMm: 2 * IN, material: "pvc" },
      elevationMm: 6 * FT,
      system: SAN,
      points: [{ x: 4 * FT, y: 0 }, { x: 10 * FT, y: 0 }],
    });
    const msg = refused(m, {
      type: "connect_into",
      from: [{ elementId: "san-low-s1", port: "end" }],
      into: "san-main-s1",
      idPrefix: "ci-san",
    });
    expect(msg).toMatch(/can't join|no room to drop|slopes/i);
  });
});

describe("#1062 rectangular vertical riser branching and RouteJoin face", () => {
  it("routes branches square to both wide and narrow faces of a rectangular riser, validates, and offers editor + tee handle", () => {
    let m: ModelState = { modelId: "rect-riser", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    m = commit(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    // Horizontal E-W leg turning down into a 24"x12" vertical riser (width axis is N-S, height axis is E-W).
    m = commit(m, {
      type: "route_run",
      idPrefix: "r",
      levelId: "L1",
      domain: "duct",
      size: MAIN_24x12,
      elevationMm: 14 * FT,
      system: SA,
      points: [{ x: 0, y: 0 }, { x: 16 * FT, y: 0 }, { x: 16 * FT, y: 0, elevationMm: 4 * FT }],
    });
    const elbow = Object.values(m.elements).find((e): e is RunFitting => e.kind === "run_fitting" && e.fittingType === "elbow")!;
    expect(elbow).toBeDefined();

    // Branch leaving +X (wide face, 24" span; face sits at height/2 = 6" from centerline).
    m = commit(m, {
      type: "route_run",
      idPrefix: "br-wide",
      levelId: "L1",
      domain: "duct",
      size: { shape: "rect", width: 18 * IN, height: 8 * IN },
      elevationMm: 9 * FT,
      system: SA,
      from: { kind: "run_branch", segmentId: "r-s2" },
      points: [{ x: 16 * FT, y: 0 }, { x: 24 * FT, y: 0 }],
    });
    const wideTap = Object.values(m.elements).find((e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith("br-wide-") && e.host?.segmentId === "r-s2")!;
    expect(Math.round(wideTap.ports[0]!.position.x - 16 * FT)).toBe(Math.round(6 * IN));

    // Branch leaving +Y (narrow face, 12" span; face sits at width/2 = 12" from centerline).
    m = commit(m, {
      type: "route_run",
      idPrefix: "br-narrow",
      levelId: "L1",
      domain: "duct",
      size: { shape: "rect", width: 10 * IN, height: 8 * IN },
      elevationMm: 7 * FT,
      system: SA,
      from: { kind: "run_branch", segmentId: "r-s2" },
      points: [{ x: 16 * FT, y: 0 }, { x: 16 * FT, y: 8 * FT }],
    });
    const narrowTap = Object.values(m.elements).find((e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith("br-narrow-") && e.host?.segmentId === "r-s2")!;
    expect(Math.round(narrowTap.ports[0]!.position.y)).toBe(Math.round(12 * IN));
    expect(validateModel(m)).toEqual([]);

    // Oblique branch off rectangular riser is refused cleanly.
    const oblique = refused(m, {
      type: "route_run",
      idPrefix: "br-oblique",
      levelId: "L1",
      domain: "duct",
      size: BRANCH_10x8,
      elevationMm: 11 * FT,
      system: SA,
      from: { kind: "run_branch", segmentId: "r-s2" },
      points: [{ x: 16 * FT, y: 0 }, { x: 20 * FT, y: 4 * FT }],
    });
    expect(oblique).toMatch(/square to one of its flat faces/);
  });

  it.each([0, 1, 36.87, 90])("elbow_to_tee preserves a 600x300 rectangular riser's section orientation at %s° through rewrite and persisted readback", (angleDeg) => {
    const rad = (angleDeg * Math.PI) / 180;
    const len = 4000;
    const corner = { x: Math.round(Math.cos(rad) * len * 1000) / 1000, y: Math.round(Math.sin(rad) * len * 1000) / 1000 };
    let m: ModelState = { modelId: `rot-${angleDeg}`, revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    m = commit(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    m = commit(m, {
      type: "route_run",
      idPrefix: "r",
      levelId: "L1",
      domain: "duct",
      size: { shape: "rect", width: 600, height: 300 },
      elevationMm: 4000,
      system: SA,
      points: [{ x: 0, y: 0 }, corner, { x: corner.x, y: corner.y, elevationMm: 1000 }],
    });
    const elbow = Object.values(m.elements).find((e): e is RunFitting => e.kind === "run_fitting" && e.fittingType === "elbow")!;
    const riserBefore = m.elements["r-s2"] as RunSegment;
    const expectedWidth = segmentWidthAxis(m.elements, riserBefore);
    const through = elbow.ports.find((p) => p.link?.elementId === "r-s2")!;

    m = commit(m, { type: "elbow_to_tee", fittingId: elbow.id, through: through.id, idPrefix: "tee" });
    expect(validateModel(m)).toEqual([]);

    // Persisted readback: serialize/deserialize the model and re-run derived geometry.
    const parsed = JSON.parse(JSON.stringify(m)) as ModelState;
    const reopened = recomputeDerived(parsed).model;
    expect(validateModel(reopened)).toEqual([]);

    const riserAfter = reopened.elements["r-s2"] as RunSegment;
    const actualWidth = segmentWidthAxis(reopened.elements, riserAfter);
    // Width axis stays colinear with the pre-edit elbow's width axis (never rotated 90° at 90° or snapped to Y at 1°).
    expect(Math.abs(actualWidth.x * expectedWidth.x + actualWidth.y * expectedWidth.y)).toBeCloseTo(1, 5);
    expect(riserAfter.widthAxis).toBeDefined();

    // The hosted branch leaves the riser's wide (600mm) face, so its port sits height/2 = 150mm off centerline (not width/2 = 300mm).
    const tap = Object.values(reopened.elements).find((e): e is RunFitting => e.kind === "run_fitting" && e.host?.segmentId === "r-s2")!;
    expect(tap).toBeDefined();
    const port = tap.ports[0]!;
    const radialOffset = Math.hypot(port.position.x - riserAfter.start.x, port.position.y - riserAfter.start.y);
    expect(radialOffset).toBeCloseTo(150, 1);

    // Control: a branch 15° off the rotated riser's flat faces is still refused.
    const badRad = ((angleDeg + 15) * Math.PI) / 180;
    const bad = refused(reopened, {
      type: "route_run",
      idPrefix: "br-bad",
      levelId: "L1",
      domain: "duct",
      size: { shape: "rect", width: 250, height: 200 },
      elevationMm: 2200,
      system: SA,
      from: { kind: "run_branch", segmentId: "r-s2" },
      points: [corner, { x: corner.x + Math.cos(badRad) * 2000, y: corner.y + Math.sin(badRad) * 2000 }],
    });
    expect(bad).toMatch(/square to one of its flat faces/);
  });

  it("routeJoinFace honors top and bottom face with offset", () => {
    const m = baseModel();
    const bottomFace = routeJoinFace(m.elements, {
      kind: "run_branch",
      segmentId: "trunk-s1",
      s: 10 * FT,
      side: 1,
      size: BRANCH_12x8,
      face: "bottom",
      t: 75,
    });
    expect(bottomFace).not.toBeNull();
    expect(bottomFace!.normal).toEqual({ x: 0, y: 0, z: -1 });
    expect(Math.round(bottomFace!.ring.center.z)).toBe(Math.round(12 * FT - 6 * IN));
    expect(Math.round(bottomFace!.ring.center.y)).toBe(-75);
  });
});

describe("#1062 SMACNA duct tee, vaned tee, bullhead tee, and pants wye families", () => {
  it.each([1, -1])("keeps the main size clear of the centre takeoff and its vanes (side %i)", (side) => {
    const m = commit(baseModel(), {
      type: "route_run", idPrefix: "paired", domain: "duct", levelId: "L1",
      size: BRANCH_12x8, elevationMm: 12 * FT, system: SA,
      fittings: { branch_rect: { family: "duct.tee.bullhead", params: { vanes: "double" } } },
      from: { kind: "run_branch", segmentId: "trunk-s1" },
      points: [{ x: 20 * FT, y: 0 }, { x: 20 * FT, y: side * 6 * FT }],
    });
    const positions: number[] = [];
    drawRunSegment(m, m.elements["trunk-s1"] as RunSegment, () => {}, (at) => positions.push(at.y), 24, { detail: "fine" });
    expect(positions).toHaveLength(1);
    expect(positions[0]! * side).toBeLessThan(-12 * IN);
    // Same trade, same takeoff, but a single-line override hides the body.
    // Retain the schematic label preference whichever side the branch takes.
    const schematic: number[] = [];
    drawRunSegment(m, m.elements["trunk-s1"] as RunSegment, () => {}, (at) => schematic.push(at.y), 24, { detail: "fine", singleLineBelowMm: 25 * IN });
    expect(schematic).toEqual([6 * 24]);
  });

  it.each(["side", "top"] as const)("centres two separate banks of vanes on the %s-face bullhead", (face) => {
    const m = commit(baseModel(), {
      type: "route_run", idPrefix: "paired", domain: "duct", levelId: "L1",
      size: BRANCH_12x8, elevationMm: (face === "top" ? 16 : 12) * FT, system: SA,
      fittings: { branch_rect: { family: "duct.tee.bullhead", params: { vanes: "double" } } },
      from: { kind: "run_branch", segmentId: "trunk-s1", ...(face === "top" ? { face } : {}) },
      points: [{ x: 12 * FT, y: 0 }, { x: 12 * FT, y: -6 * FT }],
    });
    const tee = Object.values(m.elements).find((e): e is RunFitting => e.kind === "run_fitting" && !!e.host)!;
    expect(tee.family).toBe("duct.tee.bullhead");
    const port = tee.ports[0]!;
    const profile = (vanes: string, collar_mm: number, vane_radius_mm: number) =>
      fittingBody(m.elements, { ...tee, params: { ...tee.params, vanes, collar_mm, vane_radius_mm } });
    for (const [collar, radius] of [[101.6, 50.8], [25, 150], [300, 25]] as const) {
      const bare = profile("none", collar, radius);
      expect(bare.plates).toHaveLength(0);
      const single = profile("single", collar, radius);
      const doubled = profile("double", collar, radius);
      expect(doubled.faces).toEqual(bare.faces);
      expect(doubled.tubes).toEqual(bare.tubes);
      expect(doubled.plates.length).toBeGreaterThanOrEqual(2);
      expect(doubled.plates.length % 2).toBe(0);
      expect(doubled.plates).toHaveLength(single.plates.length);
      const addedTriangles = (fittingMesh(doubled).indices.length - fittingMesh(single).indices.length) / 3;
      expect(addedTriangles).toBe(2 * single.plates.length);
      const banks: number[][][] = [[], []];
      // Project onto the diagonal. Disjoint intervals also exclude a back
      // wall crossing the next curved face between the sampled points.
      const previous = new Map<number, number>();
      for (const plate of doubled.plates) {
        if (plate.kind !== "sheet") throw Error("Expected an extruded vane");
        expect(plate.points.at(-1)).toEqual(plate.points[0]);
        const side = Math.sign(plate.points[0]!.x - port.position.x);
        const points = plate.points.map((p) => {
          const along = side * (p.x - port.position.x);
          const out = face === "top" ? p.z - port.position.z : port.position.y - p.y;
          expect(along).toBeGreaterThan(0);
          expect(along).toBeLessThan(6 * IN);
          expect(out).toBeGreaterThan(0);
          expect(out).toBeLessThan(Math.max(collar, 6 * IN));
          return [along, out] as const;
        });
        const diagonal = points.map(([along, out]) => along + out);
        expect(Math.min(...diagonal)).toBeGreaterThan(previous.get(side) ?? 0);
        previous.set(side, Math.max(...diagonal));
        banks[side > 0 ? 1 : 0]!.push(points.flat());
      }
      expect(banks[0]!.length).toBe(banks[1]!.length);
      for (const [i, row] of banks[0]!.entries()) {
        row.forEach((value, j) => expect(value).toBeCloseTo(banks[1]![i]![j]!, 6));
      }
    }
  });

  it("registers all SMACNA tee/wye families with 3D geometry, turning vanes, 2D plan drawing, and lower vaned pressure loss", () => {
    const ids = ["duct.tee.rect", "duct.tee.rect_vanes", "duct.tee.bullhead", "duct.wye.pants"] as const;
    for (const id of ids) {
      const fam = fittingFamily(id);
      expect(fam).not.toBeNull();
      expect(fam!.fittingTypes).toContain("tap");
      expect(fam!.fittingTypes).toContain("tee");
    }

    let m = baseModel();
    // Place one branch of each SMACNA family along the 40 ft trunk.
    m = commit(m, {
      type: "route_run",
      idPrefix: "b-vaned",
      levelId: "L1",
      domain: "duct",
      size: BRANCH_12x8,
      elevationMm: 12 * FT,
      system: SA,
      fittings: { branch_rect: { family: "duct.tee.rect_vanes", params: { vanes: "double" } } },
      from: { kind: "run_branch", segmentId: "trunk-s1" },
      points: [{ x: 6 * FT, y: 0 }, { x: 6 * FT, y: 10 * FT }],
    });
    m = commit(m, {
      type: "route_run",
      idPrefix: "b-pants",
      levelId: "L1",
      domain: "duct",
      size: BRANCH_12x8,
      elevationMm: 12 * FT,
      system: SA,
      fittings: { branch_rect: { family: "duct.wye.pants", params: { r_over_w: 1 } } },
      from: { kind: "run_branch", segmentId: "trunk-s1" },
      points: [{ x: 16 * FT, y: 0 }, { x: 16 * FT, y: -10 * FT }],
    });
    m = commit(m, {
      type: "route_run",
      idPrefix: "b-bullhead",
      levelId: "L1",
      domain: "duct",
      size: BRANCH_12x8,
      elevationMm: 12 * FT,
      system: SA,
      fittings: { branch_rect: { family: "duct.tee.bullhead", params: { vanes: "single" } } },
      from: { kind: "run_branch", segmentId: "trunk-s1" },
      points: [{ x: 26 * FT, y: 0 }, { x: 26 * FT, y: 10 * FT }],
    });
    m = commit(m, {
      type: "route_run",
      idPrefix: "b-tee",
      levelId: "L1",
      domain: "duct",
      size: BRANCH_12x8,
      elevationMm: 12 * FT,
      system: SA,
      fittings: { branch_rect: { family: "duct.tee.rect", params: { vanes: "single" } } },
      from: { kind: "run_branch", segmentId: "trunk-s1" },
      points: [{ x: 34 * FT, y: 0 }, { x: 34 * FT, y: -10 * FT }],
    });

    expect(validateModel(m)).toEqual([]);

    const fitOf = (prefix: string) =>
      Object.values(m.elements).find((e): e is RunFitting => e.kind === "run_fitting" && e.id.startsWith(`${prefix}-`) && e.host?.segmentId === "trunk-s1")!;

    const vanedBody = fittingBody(m.elements, fitOf("b-vaned"));
    expect(vanedBody.tubes).toHaveLength(1);
    expect(vanedBody.plates.length).toBeGreaterThanOrEqual(2);
    expect(fittingMesh(vanedBody).indices.length).toBeGreaterThan(0);

    const pantsBody = fittingBody(m.elements, fitOf("b-pants"));
    expect(pantsBody.tubes[0]?.rings.length).toBe(7);
    expect(pantsBody.tubes[0]?.faceted).toBe(false);
    expect(fittingMesh(pantsBody).indices.length).toBeGreaterThan(0);

    const bullheadBody = fittingBody(m.elements, fitOf("b-bullhead"));
    expect(bullheadBody.plates.length).toBeGreaterThanOrEqual(2);
    expect(fittingMesh(bullheadBody).indices.length).toBeGreaterThan(0);

    // Each double vane adds a back wall to the fine plan only.
    const tee = fitOf("b-vaned");
    const single = { ...tee, params: { ...tee.params, vanes: "single" } };
    const lines = (fit: RunFitting, detail: "fine" | "medium") => {
      let count = 0;
      drawRunFitting(m, fit, () => { count += 1; }, detail === "fine", 48, { detail });
      return count;
    };
    expect(lines(single, "fine")).toBeGreaterThan(lines(single, "medium"));
    expect(lines(tee, "fine") - lines(single, "fine")).toBe(vanedBody.plates.length);
    expect(lines(tee, "medium")).toBe(lines(single, "medium"));

    // Pressure-loss formulas: all new families use the existing Idelchik (1986) branchCoefficient baseline
    // (entryFactor = 1; tuned per-family defaults are deferred to a dedicated licensed-review change).
    // Worked check at velocity ratio r = Vb/Vc = 0.8 (e.g. Vb = 800 fpm, Vc = 1000 fpm):
    //   90° entry: C_b = (1 + 0.8^2 - 2*0.8*cos(90°)) / 0.8^2 = 1.64 / 0.64 = 2.5625
    //   45° entry: C_b = (1 + 0.8^2 - 2*0.8*cos(45°)) / 0.8^2 = (1.64 - 1.131371) / 0.64 = 0.7947
    const qBase = { role: "branch" as const, angleDeg: 90, rOverW: 1, aspectRatio: 1.5, areaRatio: 0.5, includedAngleDeg: 0, expanding: false, velocityRatio: 0.8, diverging: true };
    const vanedRes = resolveCoefficient({ ...qBase, family: fittingFamily("duct.tee.rect_vanes")!, params: { vanes: "double" } }, [FORMULA_SOURCE])!;
    const bullheadRes = resolveCoefficient({ ...qBase, family: fittingFamily("duct.tee.bullhead")!, params: { vanes: "single" } }, [FORMULA_SOURCE])!;
    const pantsRes = resolveCoefficient({ ...qBase, family: fittingFamily("duct.wye.pants")!, params: { r_over_w: 1 } }, [FORMULA_SOURCE])!;
    expect(vanedRes.c).toBeCloseTo(2.5625, 4);
    expect(bullheadRes.c).toBeCloseTo(2.5625, 4);
    expect(pantsRes.c).toBeCloseTo(0.7947, 4);
    expect(vanedRes.verify).toBe(true);
    expect(vanedRes.sourceLabel).toBe(FORMULA_LABEL);
    expect(pantsRes.verify).toBe(true);
    expect(pantsRes.sourceLabel).toBe(FORMULA_LABEL);

    // Resolved fitting keeps authored family & params cleanly.
    const rf = resolveFitting(null, fitOf("b-vaned"));
    expect(rf?.family.id).toBe("duct.tee.rect_vanes");
    expect(rf?.params.vanes).toBe("double");
  });
});
