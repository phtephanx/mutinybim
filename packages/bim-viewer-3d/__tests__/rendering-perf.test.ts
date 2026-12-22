import { performance } from "node:perf_hooks";
import * as THREE from "three";
import {
  BUILTIN_LIBRARY_VERSION,
  DEFAULT_SETTINGS,
  MATERIAL_EXTERIOR_ID_KEY,
  MATERIAL_INTERIOR_ID_KEY,
  MATERIAL_LAYER_SET_KEY,
  MATERIAL_LAYER_SET_POINT,
  MATERIAL_POINT,
  materialLayerSetOf,
  materialOf,
  resolveElementFaceMaterials,
  type BimElement,
  type MaterialDef,
  type MaterialLayerSet,
  type ModelState,
  type PartTypeDefinition,
} from "@permitzip/bim-kernel";
import { contribute, definePack, PACK_CONTRACT_VERSION, PackSet, withPackSet } from "@permitzip/bim-kernel/packs";
import { modelSolids } from "../src/native-geometry";
import { buildPbrMaterial } from "../src/pbr-textures";
import {
  ColliderSpatialIndex,
  resolveGroundHeight,
  resolveHorizontalSlide,
} from "../src/game-walk";
import {
  computeSpotTextureBudget,
  RESERVED_BASE_FRAGMENT_TEXTURES,
} from "../src/scene-lighting";

function countMaterialTextures(mat: THREE.MeshStandardMaterial): number {
  let count = 0;
  if (mat.map) count++;
  if (mat.normalMap) count++;
  if (mat.bumpMap) count++;
  if (mat.roughnessMap) count++;
  if (mat.metalnessMap) count++;
  if (mat.aoMap) count++;
  if (mat.emissiveMap) count++;
  if (mat.alphaMap) count++;
  if (mat instanceof THREE.MeshPhysicalMaterial) {
    if (mat.clearcoatMap) count++;
    if (mat.clearcoatNormalMap) count++;
    if (mat.clearcoatRoughnessMap) count++;
    if (mat.sheenColorMap) count++;
    if (mat.sheenRoughnessMap) count++;
    if (mat.transmissionMap) count++;
    if (mat.thicknessMap) count++;
  }
  return count;
}

function buildMultiFaceCampusModel(wallCount: number, roomCount: number): ModelState {
  const elements: Record<string, BimElement> = {
    L1: {
      id: "L1",
      kind: "level",
      version: 1,
      name: "Level 1",
      elevationMm: 0,
    } as unknown as BimElement,
  };

  // Add rooms arranged in a 2D campus grid
  const cols = Math.max(1, Math.ceil(Math.sqrt(roomCount)));
  for (let i = 0; i < roomCount; i++) {
    const cx = (i % cols) * 10000;
    const cy = Math.floor(i / cols) * 10000;
    const id = `room-${i}`;
    elements[id] = {
      id,
      kind: "room",
      version: 1,
      partition: { level: "L1" },
      name: `Room ${i}`,
      number: String(i + 1),
      areaSqM: 81,
      outline: [
        { x: cx, y: cy },
        { x: cx + 9000, y: cy },
        { x: cx + 9000, y: cy + 9000 },
        { x: cx, y: cy + 9000 },
      ],
    } as unknown as BimElement;
  }

  // Add multi-face exterior/interior walls that trigger wallExteriorSideSign + clipHalfPlane2d
  for (let i = 0; i < wallCount; i++) {
    const cx = (i % cols) * 10000;
    const cy = Math.floor(i / cols) * 10000;
    const id = `wall-${i}`;
    elements[id] = {
      id,
      kind: "wall",
      version: 1,
      partition: { level: "L1" },
      wallType: "exterior",
      start: { x: cx, y: cy },
      end: { x: cx + 9000, y: cy },
      thickness: 200,
      height: 3200,
      values: {
        [MATERIAL_EXTERIOR_ID_KEY]: "perf.cedar",
        [MATERIAL_INTERIOR_ID_KEY]: "perf.plaster",
      },
    } as unknown as BimElement;
  }

  return {
    modelId: "perf-multiface",
    revision: 0 as ModelState["revision"],
    elements,
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

const PERF_MATERIAL_PACK = definePack(
  { id: "perf", name: "Perf Materials", version: "1.0.0", kernel: PACK_CONTRACT_VERSION },
  [
    contribute(MATERIAL_POINT, [
      {
        id: "perf.cedar",
        name: "Perf Cedar",
        color: "#a86b3e",
        roughness: 0.6,
        metalness: 0,
        pattern: "wood",
      },
      {
        id: "perf.plaster",
        name: "Perf Plaster",
        color: "#ece5d8",
        roughness: 0.8,
        metalness: 0,
        pattern: "gypsum",
      },
    ]),
  ],
);

describe("Realistic rendering & Game Walk performance / GPU safety gates", () => {
  it("keeps fragment texture image units strictly under WebGL MAX_TEXTURE_IMAGE_UNITS(16) across all qualities", () => {
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => ({
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      putImageData: () => {},
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    let mat: THREE.MeshStandardMaterial | null = null;
    try {
      mat = buildPbrMaterial({
        group: "wall",
        color: 0xc4956a,
        roughness: 0.45,
        metalness: 0.0,
        physical: true,
        matDef: {
          id: "architecture.walnut_wood",
          name: "Walnut Wood",
          color: "#5c3d28",
          roughness: 0.38,
          metalness: 0,
          pattern: "wood",
          clearcoat: 0.34,
          clearcoatRoughness: 0.25,
        },
      });
      const matSamplers = countMaterialTextures(mat);
      // Procedural PBR binds exactly 3 maps (albedo + normal + roughness), never 4th aoMap
      expect(matSamplers).toBe(3);

      for (const reqShadows of [0, 2, 4, 6]) {
        for (const ies of [false, true]) {
          const budget = computeSpotTextureBudget({
            maxTextures: 16,
            requestedSpotShadows: reqShadows,
            iesProjection: ies,
            requestedIesMaps: 4,
          });
          // Base (matSamplers + envMap + sunShadow + transmission/clearcoat margin) + spotShadows + iesMaps <= 16
          expect(budget.maxSpotShadows + budget.maxIesSpotMaps).toBeLessThanOrEqual(16 - RESERVED_BASE_FRAGMENT_TEXTURES);
          const worstCaseSamplers = matSamplers + 2 /* env + sunShadow */ + budget.maxSpotShadows + budget.maxIesSpotMaps;
          expect(worstCaseSamplers).toBeLessThanOrEqual(12);
        }
      }

      // Low-end 8-sampler GPU safely degrades to 0 spot shadows & 0 IES maps without crashing shader compilation
      const lowEnd = computeSpotTextureBudget({ maxTextures: 8, requestedSpotShadows: 4, iesProjection: true });
      expect(lowEnd).toEqual({ maxSpotShadows: 0, maxIesSpotMaps: 0 });
    } finally {
      mat?.dispose();
      HTMLCanvasElement.prototype.getContext = origGetContext;
    }
  });

  it("extracts multi-face walls in O(N + W) linear time (no O(W * N) room/space scan blowup)", () => {
    withPackSet(PackSet.create([PERF_MATERIAL_PACK]), () => {
      const GROWTH = 8;
      const WALLS = 600;
      const ROOMS = 200;

      // modelSolids returns saved solids when it gets the same elements again, so each call
      // needs a new model. Models are built before the clock starts. Each sample extracts
      // 4,800 walls: one large model, or eight small ones.
      const extract = (scale: number, count: number) => {
        const models = Array.from({ length: count }, () => buildMultiFaceCampusModel(WALLS * scale, ROOMS * scale));
        const t0 = performance.now();
        const solids = models.map((model) => modelSolids(model));
        return { solids, ms: performance.now() - t0 };
      };

      // Each multi-face wall emits 2 split solids (exterior + interior). This also warms up the code.
      for (const { solids } of [extract(1, GROWTH), extract(GROWTH, 1)]) {
        expect(solids.flat().filter((s) => s.group === "wall").length).toBe(WALLS * GROWTH * 2);
      }

      // The fastest of five interleaved rounds ignores pauses on a busy machine.
      let smallMs = Infinity;
      let largeMs = Infinity;
      for (let round = 0; round < 5; round++) {
        smallMs = Math.min(smallMs, extract(1, GROWTH).ms);
        largeMs = Math.min(largeMs, extract(GROWTH, 1).ms);
      }

      // The same number of walls takes about as long either way. Checking every room for
      // every wall makes the large model several times slower. The limit is the same per wall
      // as before: 10x the time for 4x the walls is 2.5x.
      expect(largeMs / smallMs).toBeLessThan(2.5);
      expect(largeMs).toBeLessThan(500);
    });
  });

  it("runs GameWalkController spatial-indexed collision queries in O(1) (< 1 ms/step) on a 1,500-mesh campus", () => {
    const root = new THREE.Group();
    const wallGeo = new THREE.BoxGeometry(8, 3, 0.25);
    const floorGeo = new THREE.BoxGeometry(10, 0.2, 10);
    const mat = new THREE.MeshBasicMaterial();

    // Build a 30x25 grid of walls + floors (1,500 static meshes over 300m x 250m)
    for (let gx = 0; gx < 30; gx++) {
      for (let gz = 0; gz < 25; gz++) {
        const floor = new THREE.Mesh(floorGeo, mat);
        floor.position.set(gx * 10, -0.1, gz * 10);
        root.add(floor);

        const wall = new THREE.Mesh(wallGeo, mat);
        wall.position.set(gx * 10, 1.5, gz * 10 - 4.5);
        root.add(wall);
      }
    }
    root.updateMatrixWorld(true);

    const index = new ColliderSpatialIndex();
    const buildStart = performance.now();
    index.rebuild([root]);
    const buildMs = performance.now() - buildStart;

    expect(index.size()).toBe(1500);
    expect(buildMs).toBeLessThan(250);

    // Local neighborhood query must inspect only a tiny fraction of the 1,500 meshes
    const localCandidates = index.query(50, 50, 1.0);
    expect(localCandidates.length).toBeGreaterThan(0);
    expect(localCandidates.length).toBeLessThan(20);

    // 200 walk steps (horizontal slide + ground height snap) must stay well under 1 ms/step
    const origin = new THREE.Vector3(50, 1.65, 50);
    const delta = new THREE.Vector3(0.05, 0, -0.05);
    const stepStart = performance.now();
    for (let i = 0; i < 200; i++) {
      const safe = resolveHorizontalSlide(origin, delta, [root], 0.32, index);
      origin.x += safe.x;
      origin.z += safe.z;
      const gy = resolveGroundHeight(origin, 0, [root], 0.45, index);
      expect(gy).not.toBeNull();
    }
    const perStepMs = (performance.now() - stepStart) / 200;
    expect(perStepMs).toBeLessThan(1.0);

    wallGeo.dispose();
    floorGeo.dispose();
    mat.dispose();
  });

  it("extracts 500 placed multi-material primitive parts cleanly in < 500 ms", () => {
    const def: PartTypeDefinition = {
      familyName: "Multi-Material Credenza",
      typeName: "Standard",
      category: "generic",
      typeParams: [],
      typeValues: {},
      instanceParams: [],
      geometry: [
        { kind: "box", center: [0, 0, 360], size: [1800, 480, 680], material: "architecture.walnut_wood" },
        { kind: "box", center: [0, 0, 715], size: [1820, 500, 30], material: "architecture.marble_carrara" },
        { kind: "cylinder", center: [-800, -180, 60], radius: 18, height: 120, axis: "z", material: "architecture.brass_brushed" },
        { kind: "cylinder", center: [800, -180, 60], radius: 18, height: 120, axis: "z", material: "architecture.brass_brushed" },
        { kind: "cylinder", center: [-800, 180, 60], radius: 18, height: 120, axis: "z", material: "architecture.brass_brushed" },
        { kind: "cylinder", center: [800, 180, 60], radius: 18, height: 120, axis: "z", material: "architecture.brass_brushed" },
      ],
      connectors: [],
      symbol: [],
      tagFields: [],
      source: { kind: "builtin", libraryVersion: BUILTIN_LIBRARY_VERSION },
    };

    const elements: Record<string, BimElement> = {
      L1: {
        id: "L1",
        kind: "level",
        version: 1,
        name: "Level 1",
        elevationMm: 0,
      } as unknown as BimElement,
      "pt-credenza": {
        id: "pt-credenza",
        kind: "part_type",
        version: 1,
        definition: def,
      } as unknown as BimElement,
    };

    for (let i = 0; i < 500; i++) {
      elements[`part-${i}`] = {
        id: `part-${i}`,
        kind: "part",
        version: 1,
        partition: { level: "L1" },
        typeId: "pt-credenza",
        position: { x: (i % 25) * 3000, y: Math.floor(i / 25) * 3000 },
        offsetMm: 0,
        rotationDeg: (i % 4) * 90,
        instanceValues: {},
      } as unknown as BimElement;
    }

    const model: ModelState = {
      modelId: "perf-parts",
      revision: 0 as ModelState["revision"],
      elements,
      connections: [],
      settings: DEFAULT_SETTINGS,
    };

    const t0 = performance.now();
    const solids = modelSolids(model);
    const elapsedMs = performance.now() - t0;

    // 500 parts * 6 primitives = 3,000 solids carrying their per-primitive materialIds
    const partSolids = solids.filter((s) => s.elementId.startsWith("part-"));
    expect(partSolids.length).toBe(3000);
    expect(partSolids.some((s) => s.materialId === "architecture.walnut_wood")).toBe(true);
    expect(partSolids.some((s) => s.materialId === "architecture.marble_carrara")).toBe(true);
    expect(partSolids.some((s) => s.materialId === "architecture.brass_brushed")).toBe(true);
    expect(elapsedMs).toBeLessThan(500);
  });

  it("resolves 50,000 material and layer-set lookups in O(1) via packSet.memo (< 150 ms)", () => {
    const mats: MaterialDef[] = [];
    const sets: MaterialLayerSet[] = [];
    for (let i = 0; i < 120; i++) {
      mats.push({
        id: `trade.mat_${i}`,
        name: `Trade Material ${i}`,
        color: "#b0b8c0",
        roughness: 0.55,
        metalness: 0.1,
      });
    }
    for (let i = 0; i < 40; i++) {
      sets.push({
        id: `trade.assembly_${i}`,
        name: `Trade Assembly ${i}`,
        layers: [
          { materialId: `trade.mat_${i % 120}`, thicknessMm: 20, function: "finish" },
          { materialId: `trade.mat_${(i + 1) % 120}`, thicknessMm: 100, function: "structure" },
          { materialId: `trade.mat_${(i + 2) % 120}`, thicknessMm: 16, function: "finish" },
        ],
      });
    }
    const pack = definePack(
      {
        id: "trade",
        name: "Perf Material Index",
        version: "1.0.0",
        kernel: PACK_CONTRACT_VERSION,
      },
      [
        contribute(MATERIAL_POINT, mats),
        contribute(MATERIAL_LAYER_SET_POINT, sets),
      ],
    );
    const packSet = PackSet.create([pack]);
    const model: ModelState = {
      modelId: "perf-mat-index",
      revision: 0 as ModelState["revision"],
      elements: {
        "w-ls": {
          id: "w-ls",
          kind: "wall",
          version: 1,
          levelId: "L1",
          start: { x: 0, y: 0 },
          end: { x: 5000, y: 0 },
          heightMm: 3000,
          thicknessMm: 200,
          values: { [MATERIAL_LAYER_SET_KEY]: "trade.assembly_17" },
        } as unknown as BimElement,
      },
      connections: [],
      settings: DEFAULT_SETTINGS,
    };

    withPackSet(packSet, () => {
      // Warm memoized index once
      expect(materialOf("trade.mat_119")?.id).toBe("trade.mat_119");
      expect(materialLayerSetOf("trade.assembly_17")?.id).toBe("trade.assembly_17");
      const faces = resolveElementFaceMaterials(model, model.elements["w-ls"]!);
      expect(faces.exterior?.id).toBe("trade.mat_17");
      expect(faces.interior?.id).toBe("trade.mat_19");

      const t0 = performance.now();
      for (let i = 0; i < 50_000; i++) {
        const m = materialOf(`trade.mat_${i % 120}`);
        if (!m) throw new Error("missing material");
      }
      const elapsedMs = performance.now() - t0;
      expect(elapsedMs).toBeLessThan(150);
    });
  });

  it("keeps CSM (3 cascades) + PBR maps + spot shadows + IES strictly within WebGL2 MAX_TEXTURE_IMAGE_UNITS (16)", () => {
    const budget = computeSpotTextureBudget({
      maxTextures: 16,
      requestedSpotShadows: 3,
      iesProjection: true,
      requestedIesMaps: 2,
      directionalShadowCount: 3,
    });
    const extraDirectionalCascades = 2; // 3 cascades - 1 base directional shadow map
    const maxTotalSamplers =
      RESERVED_BASE_FRAGMENT_TEXTURES +
      extraDirectionalCascades +
      budget.maxSpotShadows +
      budget.maxIesSpotMaps;
    expect(maxTotalSamplers).toBeLessThanOrEqual(16);

    const tightBudget = computeSpotTextureBudget({
      maxTextures: 14,
      requestedSpotShadows: 3,
      iesProjection: true,
      requestedIesMaps: 2,
      directionalShadowCount: 3,
    });
    const tightTotal =
      RESERVED_BASE_FRAGMENT_TEXTURES +
      extraDirectionalCascades +
      tightBudget.maxSpotShadows +
      tightBudget.maxIesSpotMaps;
    expect(tightTotal).toBeLessThanOrEqual(14);
    expect(tightBudget.maxSpotShadows).toBeLessThanOrEqual(2);
  });
});
