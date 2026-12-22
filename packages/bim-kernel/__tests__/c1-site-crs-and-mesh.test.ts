/**
 * @jest-environment node
 *
 * Issue #312 tests:
 * - Site CRS, datum, grid-scale factor & benchmarks (`SITE_CRS_FEATURE`, `set_site_crs`, `siteMapConversion`)
 * - Discipline-neutral `KindSolidShape` `form: "mesh"` across kernel solids, projection, and 3D viewer (25,000+ triangles)
 * - `ElementKindItem.surfaceQuery`, `querySurfaceElevation`, `sampleSurfaceAlongPath`
 * - `"terrain"` target in `SURFACE_BIND_TARGETS` and `resolveBoundBody`
 */
import {
  DEFAULT_SETTINGS,
  GLOBAL_PARTITION,
  SITE_CRS_FEATURE,
  SITE_ID,
  SURFACE_BIND_TARGETS,
  applyChangeset,
  asElementId,
  asRevision,
  canonicalJson,
  commandSchema,
  executeCommand,
  kindRowFaceProblems,
  planCommit,
  resolveBoundBody,
  siteMapConversion,
  siteOf,
  withUpgradePolicy,
  type BimElement,
  type Changeset,
  type ElementKindItem,
  type KindSolidShape,
  type ModelState,
  type SurfaceEvaluator,
  type SurfaceProfilePiece,
  type Wall,
} from "../src";
import { elementSolid } from "../src/drawing/solids";
import { projectSolid, type Projector } from "../src/drawing/projection";
import { querySurfaceElevation, sampleSurfaceAlongPath, surfaceProfileAlong } from "../src/placement/terrain-query";
import { ELEMENT_KIND_POINT } from "../src/registry/element-kind-point";
import { PACK_CONTRACT_VERSION, PackSet, contribute, definePack, withPackSet } from "../src/packs";
import { elementSolids } from "../../bim-viewer-3d/src/native-geometry";

const NOW = () => "2026-12-01T00:00:00.000Z";
const ACTOR = { id: "surveyor-1", name: "Surveyor", kind: "human" as const };
let seq = 0;

function emptyModel(): ModelState {
  return {
    modelId: "m-crs-test",
    revision: asRevision(0),
    settings: DEFAULT_SETTINGS,
    elements: {
      L1: {
        id: asElementId("L1"),
        kind: "level",
        name: "Level 1",
        elevationMm: 0,
        version: 1,
        authoredRev: {},
        partition: GLOBAL_PARTITION,
      },
    },
    connections: [],
  };
}

function submitWithFeature(
  model: ModelState,
  log: Changeset[],
  command: Record<string, unknown>,
  allowCrs: boolean,
) {
  seq += 1;
  const parsed = commandSchema.parse(command);
  const req = {
    idempotencyKey: `c1-key-${seq}`,
    baseRevision: model.revision,
    actor: ACTOR,
    command: parsed,
    clientSessionId: "tab-c1",
  };
  return withUpgradePolicy((f) => allowCrs && f === SITE_CRS_FEATURE, () =>
    planCommit(model, [], req, NOW, log),
  );
}

describe("Site CRS, grid scale factor and set_site_crs", () => {
  it("refuses set_site_crs when the server does not advertise site:crs", () => {
    const model = emptyModel();
    const res = withUpgradePolicy(() => false, () =>
      executeCommand(
        model,
        commandSchema.parse({
          type: "set_site_crs",
          crs: { crsCode: "EPSG:2283", horizontalDatum: "NAD83", verticalDatum: "NAVD88", linearUnit: "ftUS" },
        }),
      ),
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.message).toMatch(/older version/i);
  });

  it("sets, patches, preserves, clears and undoes site CRS metadata and emits gridScaleFactor in siteMapConversion", () => {
    let model = emptyModel();
    const log: Changeset[] = [];

    // Default site keeps scale === 1
    expect(siteMapConversion(siteOf(model)).scale).toBe(1);

    const setRes = submitWithFeature(
      model,
      log,
      {
        type: "set_site_crs",
        crs: {
          crsCode: "EPSG:2283",
          crsLabel: "NAD83 / Synthetic State Plane North (ftUS)",
          horizontalDatum: "NAD83",
          verticalDatum: "NAVD88",
          linearUnit: "ftUS",
          gridScaleFactor: 0.9999462,
          benchmarks: [
            { id: "BM-1", name: "Monument Alpha", elevationMm: 30480, eastingMm: 100_000_000, northingMm: 200_000_000, description: "Synthetic brass disk" },
          ],
        },
      },
      true,
    );
    expect(setRes.ok).toBe(true);
    if (!setRes.ok) throw new Error(setRes.error.message);
    expect(canonicalJson(applyChangeset(model, setRes.changeset))).toBe(canonicalJson(setRes.model));
    model = setRes.model;
    log.push(setRes.changeset);

    const site = siteOf(model);
    expect(site.crs?.crsCode).toBe("EPSG:2283");
    expect(site.crs?.horizontalDatum).toBe("NAD83");
    expect(site.crs?.verticalDatum).toBe("NAVD88");
    expect(site.crs?.linearUnit).toBe("ftUS");
    expect(site.crs?.gridScaleFactor).toBe(0.9999462);
    expect(site.crs?.benchmarks).toHaveLength(1);
    expect(siteMapConversion(site).scale).toBe(0.9999462);

    // Top-level patch updates verticalDatum while keeping other fields intact
    const patchRes = submitWithFeature(model, log, { type: "set_site_crs", verticalDatum: "EGM2008" }, true);
    expect(patchRes.ok).toBe(true);
    if (!patchRes.ok) throw new Error(patchRes.error.message);
    model = patchRes.model;
    log.push(patchRes.changeset);
    expect(siteOf(model).crs?.verticalDatum).toBe("EGM2008");
    expect(siteOf(model).crs?.crsCode).toBe("EPSG:2283");
    expect(siteOf(model).crs?.gridScaleFactor).toBe(0.9999462);

    // Other site commands preserve crs
    const rotRes = submitWithFeature(model, log, { type: "set_true_north", angleDeg: 15 }, true);
    expect(rotRes.ok).toBe(true);
    if (!rotRes.ok) throw new Error(rotRes.error.message);
    model = rotRes.model;
    log.push(rotRes.changeset);
    expect(siteOf(model).trueNorthDeg).toBe(15);
    expect(siteOf(model).crs?.crsCode).toBe("EPSG:2283");
    expect(siteMapConversion(siteOf(model)).scale).toBe(0.9999462);

    // Clearing via crs: null strips crs and restores scale === 1
    const clearRes = submitWithFeature(model, log, { type: "set_site_crs", crs: null }, true);
    expect(clearRes.ok).toBe(true);
    if (!clearRes.ok) throw new Error(clearRes.error.message);
    model = clearRes.model;
    log.push(clearRes.changeset);
    expect(siteOf(model).crs).toBeUndefined();
    expect("crs" in (model.elements[SITE_ID] ?? {})).toBe(false);
    expect(siteMapConversion(siteOf(model)).scale).toBe(1);

    // Undo restores cleared CRS
    const undoRes = submitWithFeature(model, log, { type: "undo", revision: clearRes.changeset.revision }, true);
    expect(undoRes.ok).toBe(true);
    if (!undoRes.ok) throw new Error(undoRes.error.message);
    expect(siteOf(undoRes.model).crs?.crsCode).toBe("EPSG:2283");
    expect(siteMapConversion(siteOf(undoRes.model)).scale).toBe(0.9999462);
  });

  it("refuses invalid set_site_crs inputs with plain messages", () => {
    const model = emptyModel();
    const run = (cmd: Record<string, unknown>) =>
      withUpgradePolicy((f) => f === SITE_CRS_FEATURE, () => executeCommand(model, commandSchema.parse(cmd)));

    const empty = run({ type: "set_site_crs" });
    expect(!empty.ok && empty.error.message).toMatch(/at least one/i);

    const both = run({ type: "set_site_crs", crs: { crsCode: "EPSG:2283" }, verticalDatum: "NAVD88" });
    expect(!both.ok && both.error.message).toMatch(/not both/i);

    const dupBench = run({
      type: "set_site_crs",
      benchmarks: [
        { id: "BM-1", name: "A", elevationMm: 1000 },
        { id: "BM-1", name: "B", elevationMm: 2000 },
      ],
    });
    expect(!dupBench.ok && dupBench.error.message).toMatch(/Duplicate benchmark id/i);

    const first = run({ type: "set_site_crs", crsCode: "EPSG:2283" });
    expect(first.ok).toBe(true);
    if (first.ok) {
      const same = withUpgradePolicy((f) => f === SITE_CRS_FEATURE, () =>
        executeCommand(first.model, commandSchema.parse({ type: "set_site_crs", crsCode: "EPSG:2283" })),
      );
      expect(!same.ok && same.error.message).toMatch(/Nothing would change/i);
    }
  });
});

describe("KindSolidShape form: mesh (25,000+ triangles)", () => {
  it("builds kernel solid, projects without crashing, and emits a native 3D mesh solid with 25,000 triangles", () => {
    // 125 x 100 grid of quads -> 25,000 triangles, 12,726 vertices, 75,000 indices
    const cols = 125;
    const rows = 100;
    const spacingMm = 1000;
    const positionsMm: number[] = [];
    for (let r = 0; r <= rows; r++) {
      for (let c = 0; c <= cols; c++) {
        const x = c * spacingMm;
        const y = r * spacingMm;
        const z = Math.sin(c * 0.1) * 500 + Math.cos(r * 0.1) * 300;
        positionsMm.push(x, y, z);
      }
    }
    const indices: number[] = [];
    const stride = cols + 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * stride + c;
        const b = a + 1;
        const d = a + stride;
        const e = d + 1;
        indices.push(a, b, e, a, e, d);
      }
    }
    expect(indices.length / 3).toBe(25_000);

    const meshKind = "c1mesh.terrain_mesh";
    const kindRow: ElementKindItem = {
      kind: meshKind,
      label: "Synthetic ground mesh",
      solid: (): KindSolidShape => ({
        form: "mesh",
        positionsMm,
        indices,
        category: "structure",
        role: "architecture",
      }),
    };
    const pack = definePack(
      {
        id: "c1mesh",
        name: "Test Mesh Pack",
        version: "1.0.0",
        kernel: `^${PACK_CONTRACT_VERSION}`,
      },
      [contribute(ELEMENT_KIND_POINT, [kindRow])],
    );
    const set = PackSet.create([pack]);

    const meshEl = {
      id: asElementId("terrain-25k"),
      kind: meshKind,
      version: 1,
      authoredRev: {},
      partition: GLOBAL_PARTITION,
    } as unknown as BimElement;

    const model: ModelState = {
      ...emptyModel(),
      elements: { ...emptyModel().elements, [meshEl.id]: meshEl },
    };

    withPackSet(set, () => {
      // 1. Kernel drawing/solids.ts handles form: "mesh"
      const kSolid = elementSolid(model, meshEl, 0);
      expect(kSolid).not.toBeNull();
      expect(kSolid?.pieces).toEqual([]);
      expect(kSolid?.mesh?.positions.length).toBe((cols + 1) * (rows + 1) * 3);
      expect(kSolid?.mesh?.indices.length).toBe(75_000);
      expect(kSolid?.mesh?.edges.length ?? 0).toBeGreaterThan(25_000);

      // 2. Section/3D projection handles a small mesh without crashing
      const smallShape: KindSolidShape = {
        form: "mesh",
        positionsMm: [0, 0, 0, 2000, 0, 0, 2000, 2000, 500, 0, 2000, 500],
        indices: [0, 1, 2, 0, 2, 3],
        category: "structure",
        role: "architecture",
      };
      const proj: Projector = {
        project: (p) => ({ u: p.x, v: p.z, near: -p.y }),
        toViewer: { x: 0, y: -1, z: 0 },
        nearMin: -10_000,
        nearMax: 10_000,
      };
      const smallPack = PackSet.create([
        definePack(
          {
            id: "c1smallmesh",
            name: "Small Mesh",
            version: "1.0.0",
            kernel: `^${PACK_CONTRACT_VERSION}`,
          },
          [contribute(ELEMENT_KIND_POINT, [{ kind: "c1smallmesh.small_mesh", label: "Small", solid: () => smallShape }])],
        ),
      ]);
      const smallEl = {
        id: asElementId("small-1"),
        kind: "c1smallmesh.small_mesh",
        version: 1,
        authoredRev: {},
        partition: GLOBAL_PARTITION,
      } as unknown as BimElement;
      const smallModel: ModelState = { ...emptyModel(), elements: { ...emptyModel().elements, [smallEl.id]: smallEl } };
      withPackSet(smallPack, () => {
        const solid = elementSolid(smallModel, smallEl, 0);
        expect(solid).not.toBeNull();
        if (solid) {
          const projected = projectSolid(solid, proj);
          expect(projected.faces.length).toBeGreaterThan(0);
        }
      });

      // 3. bim-viewer-3d native-geometry emits a Float32Array + Uint32Array Solid in scene metres
      const solids = elementSolids(meshEl, undefined, model);
      expect(solids).toHaveLength(1);
      const s = solids[0]!;
      expect(s.shape).toBe("mesh");
      expect(s.mesh?.positions).toBeInstanceOf(Float32Array);
      expect(s.mesh?.indices).toBeInstanceOf(Uint32Array);
      expect(s.mesh?.positions.length).toBe((cols + 1) * (rows + 1) * 3);
      expect(s.mesh?.indices.length).toBe(75_000);
      // Scene bounds in metres: X spans 0..125 m, Z spans -100..0 m
      expect(s.size[0]).toBeCloseTo(125, 3);
      expect(s.size[2]).toBeCloseTo(100, 3);
      expect(s.center[0]).toBeCloseTo(62.5, 3);
      expect(s.center[2]).toBeCloseTo(-50, 3);
    });
  });
});

describe("KindSurfaceQueryFace, terrain-query, and surface binding to terrain", () => {
  const TERRAIN_KIND = "c1terrain.ground_surface";

  function makeRidgePack() {
    const row: ElementKindItem = {
      kind: TERRAIN_KIND,
      label: "Synthetic ground surface",
      surfaceQuery: (el): SurfaceEvaluator | null => {
        const rec = el as unknown as {
          readonly minX?: number;
          readonly maxX?: number;
          readonly minY?: number;
          readonly maxY?: number;
          readonly baseZ?: number;
          readonly slopeX?: number;
          readonly ridgePeakMm?: number;
        };
        const minX = rec.minX ?? 0;
        const maxX = rec.maxX ?? 10_000;
        const minY = rec.minY ?? 0;
        const maxY = rec.maxY ?? 10_000;
        const baseZ = rec.baseZ ?? 0;
        const slopeX = rec.slopeX ?? 0;
        const ridgePeak = rec.ridgePeakMm ?? 0;
        const midX = (minX + maxX) / 2;
        const halfSpan = (maxX - minX) / 2;
        return {
          boundsMm: () => ({ minX, minY, maxX, maxY }),
          elevationAt: (x, y) => {
            if (x < minX || x > maxX || y < minY || y > maxY) return null;
            const tent = ridgePeak > 0 && halfSpan > 0 ? ridgePeak * Math.max(0, 1 - Math.abs(x - midX) / halfSpan) : 0;
            return baseZ + (x - minX) * slopeX + tent;
          },
          slopeAt: (x, y) => {
            if (x < minX || x > maxX || y < minY || y > maxY) return null;
            const tentSlope = ridgePeak > 0 && halfSpan > 0 ? (x < midX ? ridgePeak / halfSpan : -ridgePeak / halfSpan) : 0;
            const riseX = slopeX + tentSlope;
            return { riseX, riseY: 0, magnitude: Math.abs(riseX) };
          },
        };
      },
    };
    return PackSet.create([
      definePack(
        {
          id: "c1terrain",
          name: "Test Terrain Pack",
          version: "1.0.0",
          kernel: `^${PACK_CONTRACT_VERSION}`,
        },
        [contribute(ELEMENT_KIND_POINT, [row])],
      ),
    ]);
  }

  it("validates surfaceQuery in kindRowFaceProblems", () => {
    expect(kindRowFaceProblems("test.ok", { surfaceQuery: () => null })).toEqual([]);
    expect(kindRowFaceProblems("test.bad", { surfaceQuery: 42 })).toEqual(["element kind test.bad: surfaceQuery must be a function"]);
  });

  it("queries elevations, tie-breaks across overlapping surfaces, and samples along paths", () => {
    const packSet = makeRidgePack();
    const existing = {
      id: asElementId("surf-existing"),
      kind: TERRAIN_KIND,
      role: "existing",
      minX: 0,
      maxX: 10_000,
      minY: 0,
      maxY: 10_000,
      baseZ: 1000,
      slopeX: 0.05,
      version: 1,
      authoredRev: {},
      partition: GLOBAL_PARTITION,
    } as unknown as BimElement;
    const proposed = {
      id: asElementId("surf-proposed"),
      kind: TERRAIN_KIND,
      role: "proposed",
      minX: 0,
      maxX: 10_000,
      minY: 0,
      maxY: 10_000,
      baseZ: 1500,
      slopeX: 0.02,
      version: 1,
      authoredRev: {},
      partition: GLOBAL_PARTITION,
    } as unknown as BimElement;
    const elements: Record<string, BimElement> = {
      ...emptyModel().elements,
      [existing.id]: existing,
      [proposed.id]: proposed,
    };

    withPackSet(packSet, () => {
      // Highest surface wins by default at x=2000: proposed=1540 > existing=1100
      const hi = querySurfaceElevation(elements, 2000, 5000);
      expect(hi?.elementId).toBe("surf-proposed");
      expect(hi?.elevationMm).toBeCloseTo(1540, 6);
      expect(hi?.slope).toEqual({ riseX: 0.02, riseY: 0, magnitude: 0.02 });

      // Lowest option picks existing
      const lo = querySurfaceElevation(elements, 2000, 5000, { pick: "lowest" });
      expect(lo?.elementId).toBe("surf-existing");
      expect(lo?.elevationMm).toBeCloseTo(1100, 6);

      // Filter by elementId
      const byId = querySurfaceElevation(elements, 4000, 5000, { elementId: asElementId("surf-existing") });
      expect(byId?.elevationMm).toBeCloseTo(1200, 6);

      // Outside bounds returns null
      expect(querySurfaceElevation(elements, 15_000, 5000)).toBeNull();

      // Path sampling along [0,0] -> [10000,0] at 2500 mm step yields 5 samples (0, 2500, 5000, 7500, 10000)
      const samples = sampleSurfaceAlongPath(
        elements,
        [{ x: 0, y: 0 }, { x: 10_000, y: 0 }],
        2500,
        { elementId: asElementId("surf-existing") },
      );
      expect(samples.map((s) => s.stationMm)).toEqual([0, 2500, 5000, 7500, 10_000]);
      expect(samples.map((s) => s.elevationMm)).toEqual([1000, 1125, 1250, 1375, 1500]);
    });
  });

  it("reads a surface exactly along a line: highest, lowest and first across surfaces, holes, and none without a profile", () => {
    const face = (raw: readonly SurfaceProfilePiece[] | null, bounds = { minX: 0, minY: -10, maxX: 1_000, maxY: 10 }): SurfaceEvaluator => ({
      elevationAt: () => 0, boundsMm: () => bounds, ...(raw === null ? {} : { profileAlong: () => raw }),
    });
    const piece = (fromMm: number, toMm: number, fromElevationMm: number, toElevationMm = fromElevationMm): SurfaceProfilePiece => ({ fromMm, toMm, fromElevationMm, toElevationMm });
    const along = (list: readonly SurfaceEvaluator[], pick?: "highest" | "lowest" | "first") => surfaceProfileAlong(list, { x: 0, y: 0 }, { x: 1_000, y: 0 }, pick);

    // Faces in any order; the first one wins where two overlap, as it does for one point.
    expect(along([face([piece(600, 1_000, 6), piece(0, 700, 0, 7)])])).toEqual([
      piece(0, 600, 0, 6), { ...piece(600, 700, 6), conflicting: true }, piece(700, 1_000, 6),
    ]);
    // Two surfaces that cross: the turning point is where they meet, on neither one's own faces.
    const rising = face([piece(0, 1_000, 0, 100)]), falling = face([piece(0, 1_000, 100, 0)]);
    expect(along([rising, falling])).toEqual([piece(0, 500, 100, 50), piece(500, 1_000, 50, 100)]);
    expect(along([rising, falling], "lowest")).toEqual([piece(0, 500, 0, 50), piece(500, 1_000, 50, 0)]);
    expect(along([rising, falling], "first")).toEqual([piece(0, 1_000, 0, 100)]);
    // A second surface fills the hole in the first.
    const holed = face([piece(0, 400, 5), piece(500, 1_000, 5)]);
    expect(along([holed])).toEqual([piece(0, 400, 5), piece(500, 1_000, 5)]);
    expect(along([holed, face([piece(300, 600, 9)])], "first")).toEqual([piece(0, 400, 5), piece(400, 500, 9), piece(500, 1_000, 5)]);
    // One surface on the line that can only be asked point by point: there is no exact answer. Off the line, it doesn't matter.
    expect(along([holed, face(null)])).toBeNull();
    expect(along([holed, face(null, { minX: 0, minY: 50, maxX: 1_000, maxY: 90 })])).toHaveLength(2);
    expect(along([])).toEqual([]);
    // A line on a surface's outer edge can round to just outside its box; one that is clear of it is still skipped.
    expect(along([face([piece(0, 1_000, 5)], { minX: 0, minY: 1e-9, maxX: 1_000, maxY: 10 })])).toEqual([piece(0, 1_000, 5)]);
    expect(along([face([piece(0, 1_000, 5)], { minX: 0, minY: 0.5, maxX: 1_000, maxY: 10 })])).toEqual([]);
  });

  it("includes terrain in SURFACE_BIND_TARGETS and binds a wall base across a ridged terrain surface", () => {
    expect(SURFACE_BIND_TARGETS).toContain("terrain");
    const packSet = makeRidgePack();
    const ridge = {
      id: asElementId("surf-ridge"),
      kind: TERRAIN_KIND,
      minX: 0,
      maxX: 10_000,
      minY: -2000,
      maxY: 2000,
      baseZ: 0,
      slopeX: 0,
      ridgePeakMm: 600,
      version: 1,
      authoredRev: {},
      partition: GLOBAL_PARTITION,
    } as unknown as BimElement;

    const wall: Wall = {
      id: asElementId("wall-retaining"),
      kind: "wall",
      start: { x: 0, y: 0 },
      end: { x: 10_000, y: 0 },
      thickness: 250,
      height: 2400,
      wallType: "generic",
      placement: {
        kind: "line",
        levelId: asElementId("L1"),
        start: { x: 0, y: 0 },
        end: { x: 10_000, y: 0 },
        startOffsetMm: 0,
        endOffsetMm: 0,
        lateral: "center",
        vertical: "bottom",
        baseSurface: { to: "terrain", elementId: asElementId("surf-ridge") },
      },
      version: 1,
      authoredRev: {},
      partition: GLOBAL_PARTITION,
    };

    const model: ModelState = {
      ...emptyModel(),
      elements: {
        ...emptyModel().elements,
        [ridge.id]: ridge,
        [wall.id]: wall,
      },
    };

    withPackSet(packSet, () => {
      const bound = resolveBoundBody(model, wall);
      expect(bound).not.toBeNull();
      expect(bound?.ok).toBe(true);
      if (bound && bound.ok) {
        expect(bound.sourceIds).toEqual(["surf-ridge"]);
        expect(bound.startOffsetMm).toBe(0);
        expect(bound.endOffsetMm).toBe(0);
        expect(bound.profile).not.toBeNull();
        // Midpoint at 5000 mm captures the 600 mm terrain ridge peak
        const mid = bound.profile?.find((pt) => pt.atMm === 5000);
        expect(mid?.baseMm).toBe(600);
        expect(mid?.topMm).toBe(3000);
      }
    });

    // Without any terrain surface registered, binding refuses cleanly
    const bareModel: ModelState = {
      ...emptyModel(),
      elements: { ...emptyModel().elements, [wall.id]: wall },
    };
    const missing = resolveBoundBody(bareModel, wall);
    expect(missing?.ok).toBe(false);
    if (missing && !missing.ok) {
      expect(missing.reason).toMatch(/terrain surface/i);
    }
  });
});
