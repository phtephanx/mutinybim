/**
 * @jest-environment node
 */
import * as THREE from "three";
import { ModelViewer3D } from "../src/viewer";
import {
  DEFAULT_SETTINGS,
  DEFAULT_SITE,
  ELEMENT_KIND_POINT,
  GLOBAL_PARTITION,
  MATERIAL_POINT,
  SITE_ID,
  VISUAL_ASSET_POINT,
  asElementId,
  type BimElement,
  type ElementKindItem,
  type MaterialDef,
  type ModelState,
  type SiteElement,
  type SiteFrame,
  type SiteVisualContext,
  type SurfaceEvaluator,
  type VisualAssetDef,
} from "@permitzip/bim-kernel";
import {
  PACK_CONTRACT_VERSION,
  PackSet,
  contribute,
  definePack,
  withPackSet,
} from "@permitzip/bim-kernel/packs";
import {
  DEFAULT_ATMOSPHERE_STATE,
  DEFAULT_SITE_CONTEXT_VISIBILITY,
  kelvinToHex,
  synthesizeSolarSceneConfig,
} from "../src/atmosphere-controller";
import { ColliderSpatialIndex, resolveHorizontalSlide } from "../src/game-walk";
import { kernelToScene, MM } from "../src/coords";
import { SCENE_LIGHTING_PRESETS } from "../src/scene-lighting";
import {
  applyInteriorEnclosureLighting,
  detectCameraInteriorEnclosure,
} from "../src/enclosed-interior";
import { buildProfileRunSolids } from "../src/cable-tray-geometry";
import {
  SITE_CONTEXT_GROUP_NAME,
  SiteContextRenderer,
  isSafeSiteImageryUri,
} from "../src/site-context";

function emptyModel(modelId = "site-context-test"): ModelState {
  return { modelId, revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
}

function rgbOf(hex: number): readonly [number, number, number] {
  return [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
}

function lumaOf(hex: number): number {
  const [r, g, b] = rgbOf(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

const TEST_PACK_ID = "sitecontexttest";
const TEST_TERRAIN_KIND = `${TEST_PACK_ID}.surface`;
const TEST_TREE_ASSET_ID = `${TEST_PACK_ID}.deciduous_tree`;
const TEST_MARKER_ASSET_ID = `${TEST_PACK_ID}.entry_marker`;
const TEST_CONTEXT_MAT_ID = `${TEST_PACK_ID}.limestone_context`;

interface TestTerrainRecord {
  readonly id: ReturnType<typeof asElementId>;
  readonly kind: typeof TEST_TERRAIN_KIND;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly baseZ: number;
  readonly slopeX: number;
  readonly version: number;
  readonly authoredRev: Record<string, never>;
  readonly partition: typeof GLOBAL_PARTITION;
}

function makeTestPackSet(): PackSet {
  const terrainKindRow: ElementKindItem = {
    kind: TEST_TERRAIN_KIND,
    label: "Synthetic site surface",
    surfaceQuery: (el): SurfaceEvaluator | null => {
      const rec = el as unknown as Partial<TestTerrainRecord>;
      const minX = rec.minX ?? -50_000;
      const maxX = rec.maxX ?? 50_000;
      const minY = rec.minY ?? -50_000;
      const maxY = rec.maxY ?? 50_000;
      const baseZ = rec.baseZ ?? 0;
      const slopeX = rec.slopeX ?? 0;
      return {
        boundsMm: () => ({ minX, minY, maxX, maxY }),
        elevationAt: (x, y) => {
          if (x < minX || x > maxX || y < minY || y > maxY) return null;
          return baseZ + (x - minX) * slopeX;
        },
      };
    },
  };

  const treeAsset: VisualAssetDef = {
    id: TEST_TREE_ASSET_ID,
    name: "Deciduous Tree",
    catalogKind: "vegetation",
    uri: "https://assets.example.com/tree.glb",
    format: "glb",
    boundsMm: { widthMm: 3600, depthMm: 3600, heightMm: 6000 },
    previewColor: "#4f7a4b",
  };

  const bollardAsset: VisualAssetDef = {
    id: TEST_MARKER_ASSET_ID,
    name: "Entry Marker",
    catalogKind: "context",
    uri: "https://assets.example.com/marker.glb",
    format: "glb",
    boundsMm: { widthMm: 400, depthMm: 400, heightMm: 1100 },
    previewColor: "#707882",
  };

  const contextMat: MaterialDef = {
    id: TEST_CONTEXT_MAT_ID,
    name: "Limestone Context",
    color: "#c8c2b6",
    roughness: 0.92,
    metalness: 0,
  };

  return PackSet.create([
    definePack(
      {
        id: TEST_PACK_ID,
        name: "Site Context Test Pack",
        version: "1.0.0",
        kernel: `^${PACK_CONTRACT_VERSION}`,
      },
      [
        contribute(ELEMENT_KIND_POINT, [terrainKindRow]),
        contribute(VISUAL_ASSET_POINT, [treeAsset, bollardAsset]),
        contribute(MATERIAL_POINT, [contextMat]),
      ],
    ),
  ]);
}

function makeModelWithSiteContext(
  visualContext: SiteVisualContext | undefined,
  terrain?: Partial<TestTerrainRecord>,
): ModelState {
  const base = emptyModel();
  const siteEl: SiteElement = {
    id: asElementId(SITE_ID),
    ...DEFAULT_SITE,
    ...(visualContext !== undefined ? { visualContext } : {}),
    version: 1,
    authoredRev: {},
    partition: GLOBAL_PARTITION,
  };

  const elements: Record<string, BimElement> = {
    ...base.elements,
    [SITE_ID]: siteEl as unknown as BimElement,
  };

  if (terrain) {
    const rec: TestTerrainRecord = {
      id: asElementId("terrain-1"),
      kind: TEST_TERRAIN_KIND,
      minX: terrain.minX ?? 0,
      maxX: terrain.maxX ?? 40_000,
      minY: terrain.minY ?? 0,
      maxY: terrain.maxY ?? 40_000,
      baseZ: terrain.baseZ ?? 1000,
      slopeX: terrain.slopeX ?? 0.05,
      version: 1,
      authoredRev: {},
      partition: GLOBAL_PARTITION,
    };
    elements[rec.id] = rec as unknown as BimElement;
  }

  return {
    ...base,
    elements,
  };
}

describe("kelvinToHex", () => {
  it("maps warm, neutral daylight, and cool color temperatures to physically ordered sRGB hex values", () => {
    const candle = kelvinToHex(1900);
    const warmIncandescent = kelvinToHex(2700);
    const daylight = kelvinToHex(6500);
    const coolSky = kelvinToHex(12000);
    const deepBlue = kelvinToHex(25000);

    const [cr, cg, cb] = rgbOf(candle);
    expect(cr).toBe(255);
    expect(cg).toBeGreaterThan(100);
    expect(cg).toBeLessThan(180);
    expect(cb).toBe(0);

    const [wr, wg, wb] = rgbOf(warmIncandescent);
    expect(wr).toBe(255);
    expect(wr).toBeGreaterThan(wg);
    expect(wg).toBeGreaterThan(wb);
    expect(wb).toBeGreaterThan(0);

    const [dr, dg, db] = rgbOf(daylight);
    expect(dr).toBeGreaterThanOrEqual(245);
    expect(dg).toBeGreaterThanOrEqual(245);
    expect(db).toBeGreaterThanOrEqual(245);

    const [sr, sg, sb] = rgbOf(coolSky);
    expect(sb).toBe(255);
    expect(sb).toBeGreaterThan(sg);
    expect(sg).toBeGreaterThan(sr);

    const [br, , bb] = rgbOf(deepBlue);
    expect(bb).toBe(255);
    expect(br).toBeLessThan(sr);
  });

  it("clamps out-of-range and non-finite inputs to valid 24-bit RGB integers", () => {
    const low = kelvinToHex(100);
    const floor = kelvinToHex(1000);
    const high = kelvinToHex(99999);
    const ceil = kelvinToHex(40000);
    const nanVal = kelvinToHex(Number.NaN);
    const infVal = kelvinToHex(Number.POSITIVE_INFINITY);

    expect(low).toBe(floor);
    expect(high).toBe(ceil);
    expect(nanVal).toBe(kelvinToHex(6500));
    expect(infVal).toBe(kelvinToHex(6500));

    for (const hex of [low, high, nanVal, infVal]) {
      expect(Number.isInteger(hex)).toBe(true);
      expect(hex).toBeGreaterThanOrEqual(0x000000);
      expect(hex).toBeLessThanOrEqual(0xffffff);
    }
  });
});

describe("synthesizeSolarSceneConfig", () => {
  const richmondSite: SiteFrame = {
    ...DEFAULT_SITE,
    trueNorthDeg: 0,
    location: {
      latitudeDeg: 37.5407,
      longitudeDeg: -77.436,
      timeZoneOffsetHours: -5,
      label: "Richmond, VA",
    },
  };

  it("exposes sensible default atmosphere and site-context visibility state", () => {
    expect(DEFAULT_SITE_CONTEXT_VISIBILITY).toEqual({
      terrain: true,
      imagery: true,
      massing: true,
      scatter: true,
    });
    expect(DEFAULT_ATMOSPHERE_STATE.preset).toBe("noon");
    expect(DEFAULT_ATMOSPHERE_STATE.useSolarTime).toBe(false);
    expect(DEFAULT_ATMOSPHERE_STATE.hdriMode).toBe("auto");
    expect(DEFAULT_ATMOSPHERE_STATE.emitterDimmer).toBe(1);
    expect(DEFAULT_ATMOSPHERE_STATE.emitterColorTempK).toBeNull();
    expect(DEFAULT_ATMOSPHERE_STATE.siteContext).toEqual(DEFAULT_SITE_CONTEXT_VISIBILITY);
  });

  it("synthesizes distinct calibrated regimes across midday daylight, golden hour, and deep night", () => {
    // Summer solstice (day 172) at Richmond, VA (UTC-5 standard time):
    // Solar noon ~12:11, sunset ~19:35.
    const midday = synthesizeSolarSceneConfig(richmondSite, 12.2, 172);
    const goldenHour = synthesizeSolarSceneConfig(richmondSite, 19.0, 172);
    const night = synthesizeSolarSceneConfig(richmondSite, 23.0, 172);

    // Midday daylight
    expect(midday.solar.isDaylight).toBe(true);
    expect(midday.solar.altitudeDeg).toBeGreaterThan(60);
    expect(midday.config.mood).toBe("day");
    expect(midday.config.sunElevationDeg).toBeCloseTo(midday.solar.altitudeDeg, 2);
    expect(midday.config.sunIntensity).toBeGreaterThan(2.0);
    expect(lumaOf(midday.config.backgroundHex)).toBeGreaterThan(0.85);

    // Golden hour (low positive sun ~5–9° above horizon)
    expect(goldenHour.solar.altitudeDeg).toBeGreaterThan(0);
    expect(goldenHour.solar.altitudeDeg).toBeLessThan(10);
    expect(goldenHour.config.mood).toBe("evening");
    expect(goldenHour.config.sunIntensity).toBeLessThan(midday.config.sunIntensity);
    expect(goldenHour.config.sunIntensity).toBeGreaterThan(night.config.sunIntensity);
    expect(goldenHour.config.emitterFactor).toBeGreaterThan(midday.config.emitterFactor);

    // Golden hour sun tint is noticeably warmer (higher red-to-blue ratio) than midday sun
    const [mr, , mb] = rgbOf(midday.config.sunColorHex);
    const [gr, , gb] = rgbOf(goldenHour.config.sunColorHex);
    expect(gr / Math.max(1, gb)).toBeGreaterThan(mr / Math.max(1, mb));

    // Deep night
    expect(night.solar.isDaylight).toBe(false);
    expect(night.solar.altitudeDeg).toBeLessThan(-10);
    expect(night.config.mood).toBe("night");
    expect(night.config.preset).toBe("night");
    expect(lumaOf(night.config.backgroundHex)).toBeLessThan(0.2);
    expect(night.config.sunIntensity).toBeLessThan(0.6);
    expect(night.config.sunElevationDeg).toBeGreaterThanOrEqual(18);
    expect(night.config.emitterFactor).toBeCloseTo(1.0, 3);
  });

  it("rotates solar azimuth accurately with site.trueNorthDeg and aligns with scene coordinates", () => {
    const rotatedSite: SiteFrame = {
      ...richmondSite,
      trueNorthDeg: 60,
    };

    const base = synthesizeSolarSceneConfig(richmondSite, 14.5, 172);
    const rotated = synthesizeSolarSceneConfig(rotatedSite, 14.5, 172);

    expect(rotated.solar.altitudeDeg).toBeCloseTo(base.solar.altitudeDeg, 5);
    const expectedAzDelta = ((rotated.config.sunAzimuthDeg - base.config.sunAzimuthDeg) % 360 + 360) % 360;
    expect(expectedAzDelta).toBeCloseTo(60, 1);

    // Verify SceneLightingController's (cos(az)*cos(el), sin(el), sin(az)*cos(el)) matches kernelToScene(directionModel)
    const azRad = (rotated.config.sunAzimuthDeg * Math.PI) / 180;
    const elRad = (rotated.config.sunElevationDeg * Math.PI) / 180;
    const sceneLightDir: readonly [number, number, number] = [
      Math.cos(azRad) * Math.cos(elRad),
      Math.sin(elRad),
      Math.sin(azRad) * Math.cos(elRad),
    ];
    const [dx, dy, dz] = rotated.solar.directionModel;
    // kernelToScene multiplies by MM; divide by MM to compare unit vectors directly.
    const expectedSceneDir = kernelToScene(dx / MM, dy / MM, dz / MM);

    expect(sceneLightDir[0]).toBeCloseTo(expectedSceneDir[0], 3);
    expect(sceneLightDir[1]).toBeCloseTo(expectedSceneDir[1], 3);
    expect(sceneLightDir[2]).toBeCloseTo(expectedSceneDir[2], 3);
  });

  it("applies emitterDimmer and resolves emitterColorTempK via kelvinToHex", () => {
    const nominal = synthesizeSolarSceneConfig(richmondSite, 22.0, 172);
    const dimmedOff = synthesizeSolarSceneConfig(richmondSite, 22.0, 172, {
      emitterDimmer: 0,
    });
    const halfDim = synthesizeSolarSceneConfig(richmondSite, 22.0, 172, {
      emitterDimmer: 0.5,
      emitterColorTempK: 3000,
    });

    expect(dimmedOff.config.emitterFactor).toBe(0);
    expect(dimmedOff.emitterColorHex).toBeUndefined();
    expect(halfDim.config.emitterFactor).toBeCloseTo(nominal.config.emitterFactor * 0.5, 3);
    expect(halfDim.emitterColorHex).toBe(kelvinToHex(3000));
  });
});

describe("isSafeSiteImageryUri", () => {
  it("accepts https://, root-relative /..., and raster data:image URIs while rejecting unsafe schemes", () => {
    expect(isSafeSiteImageryUri("https://tiles.example.com/site-ortho.png")).toBe(true);
    expect(isSafeSiteImageryUri("/static/site-ortho.jpg")).toBe(true);
    expect(isSafeSiteImageryUri("data:image/png;base64,iVBORw0KGgo=")).toBe(true);

    expect(isSafeSiteImageryUri("javascript:alert(1)")).toBe(false);
    expect(isSafeSiteImageryUri("http://insecure.example.com/ortho.png")).toBe(false);
    expect(isSafeSiteImageryUri("//protocol-relative.example.com/ortho.png")).toBe(false);
    expect(isSafeSiteImageryUri("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
    expect(isSafeSiteImageryUri("")).toBe(false);
  });
});

describe("SiteContextRenderer", () => {
  it("restores imported context when leaving plan without rebuilding or resetting layer choices", () => {
    const model = makeModelWithSiteContext({
      surroundingMassing: [{
        id: "annex", heightMm: 12_000,
        outline: [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 5000, y: 5000 }, { x: 0, y: 5000 }],
      }],
    });
    const site = new SiteContextRenderer();
    const scene = new THREE.Scene();
    scene.add(site.group);
    const view = Object.create(ModelViewer3D.prototype) as ModelViewer3D;
    const noop = () => undefined;
    const controls = { getTarget: noop, dispose: noop, setLookAt: noop, setTarget: noop, mouseButtons: {}, touches: {} };
    Object.assign(view, {
      mode: "plan", scene, siteContextRenderer: site, controls, makeControls: () => controls,
      perspective: new THREE.PerspectiveCamera(), ortho: new THREE.OrthographicCamera(),
      last3dTarget: new THREE.Vector3(), planUpDeg: 0, pointerClaims: new Set(), carryControlState: noop,
      palette: {}, references: new Map(), fragments: { update: noop, models: { materials: { list: new Map() } } }, walk: { stop: noop },
      releaseCameraMode: noop, setPlanCategoriesVisible: noop, applyClipping: noop, placeMarkers: noop,
      nativeRoot: new THREE.Group(), travelGhostRoot: new THREE.Group(), nativeEntries: [], nativeEntriesByElement: new Map(),
      instanceLookup: new Map(), instanceSlotsByElement: new Map(), authoredLevels: null,
      markPlanFootprintsStale: noop, drawHighlight: noop, drawOverlay: noop, drawPlanSymbols: noop,
      drawCadUnderlays: noop, invalidateShadows: noop, refreshOrbitFallback: noop,
    });
    const visibleMassIds = () => {
      const ids: string[] = [];
      scene.traverseVisible(obj => {
        if (obj instanceof THREE.Mesh && obj.userData.siteMassingId) ids.push(obj.userData.siteMassingId);
      });
      return ids;
    };
    view.setAuthored(model);
    expect(visibleMassIds()).toEqual([]);
    view.setAuthoredLevels(null);
    view.setMode("3d");
    expect(visibleMassIds()).toEqual(["annex"]);
    view.setMode("plan");
    expect(visibleMassIds()).toEqual([]);
    site.setVisibility({ massing: false });
    view.setMode("3d");
    expect(visibleMassIds()).toEqual([]);
    site.setVisibility({ massing: true });
    expect(visibleMassIds()).toEqual(["annex"]);
    expect(site.getRebuildCount()).toBe(1);
    site.dispose();
  });

  it("builds terrain-draped imagery, surrounding massing extrusions with edges, and elevation-snapped instanced scatter", () => {
    const packSet = makeTestPackSet();
    let renderRequests = 0;

    withPackSet(packSet, () => {
      const vc: SiteVisualContext = {
        imageryDrape: {
          uri: "https://tiles.example.com/aerial.png",
          boundsMm: { minX: 0, minY: 0, maxX: 20_000, maxY: 20_000 },
          opacity: 0.85,
        },
        surroundingMassing: [
          {
            id: "neighbor-west",
            label: "West Neighbor",
            outline: [
              { x: 0, y: 0 },
              { x: 10_000, y: 0 },
              { x: 10_000, y: 8_000 },
              { x: 0, y: 8_000 },
            ],
            baseElevationMm: 500,
            heightMm: 12_000,
            materialId: TEST_CONTEXT_MAT_ID,
          },
          {
            id: "neighbor-snapped",
            outline: [
              { x: 10_000, y: 10_000 },
              { x: 20_000, y: 10_000 },
              { x: 20_000, y: 20_000 },
              { x: 10_000, y: 20_000 },
            ],
            // Omit baseElevationMm -> snaps to terrain at centroid (15000, 15000): 1000 + 15000*0.05 = 1750 mm
            heightMm: 9_000,
          },
        ],
        scatterGroups: [
          {
            id: "street-trees",
            assetId: TEST_TREE_ASSET_ID,
            instances: [
              { x: 0, y: 5_000 }, // snaps to 1000 mm -> y = 1.0 m
              { x: 10_000, y: 5_000 }, // snaps to 1500 mm -> y = 1.5 m
              { x: 20_000, y: 5_000, z: 3_200, scale: 1.25, rotationDeg: 45 }, // explicit z -> y = 3.2 m
            ],
          },
        ],
      };

      const model = makeModelWithSiteContext(vc, {
        minX: 0,
        maxX: 40_000,
        minY: 0,
        maxY: 40_000,
        baseZ: 1000,
        slopeX: 0.05,
      });

      const fakeTexture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
      const renderer = new SiteContextRenderer({
        onNeedsRender: () => {
          renderRequests += 1;
        },
        textureLoader: (_uri, onLoad) => {
          onLoad(fakeTexture);
        },
      });

      expect(renderer.group.name).toBe(SITE_CONTEXT_GROUP_NAME);
      expect(renderer.group.userData.isSiteContext).toBe(true);
      expect(renderer.imageryGroup.userData.isSiteContext).toBe(true);
      expect(renderer.massingGroup.userData.isSiteContext).toBe(true);
      expect(renderer.scatterGroup.userData.isSiteContext).toBe(true);

      const rebuilt = renderer.sync(model);
      expect(rebuilt).toBe(true);
      expect(renderer.getRebuildCount()).toBe(1);
      expect(renderRequests).toBe(1);

      // 1. Verify terrain-draped imagery conforms to sloped terrain (+25 mm lift)
      expect(renderer.imageryGroup.children.length).toBe(1);
      const imageryMesh = renderer.imageryGroup.children[0] as THREE.Mesh;
      expect(imageryMesh).toBeInstanceOf(THREE.Mesh);
      expect(imageryMesh.userData.isSiteContext).toBe(true);
      const imgMat = imageryMesh.material as THREE.MeshStandardMaterial;
      expect(imgMat.map).toBe(fakeTexture);
      expect(imgMat.transparent).toBe(true);
      expect(imgMat.opacity).toBeCloseTo(0.85, 5);

      const posAttr = imageryMesh.geometry.getAttribute("position") as THREE.BufferAttribute;
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < posAttr.count; i++) {
        const y = posAttr.getY(i);
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      // At x=0: z=1000+25=1025mm (1.025m); at x=20000: z=2000+25=2025mm (2.025m)
      expect(minY).toBeCloseTo(1.025, 3);
      expect(maxY).toBeCloseTo(2.025, 3);

      // 2. Verify surrounding context massing extrusions & subtle EdgesGeometry
      const massingMeshes = renderer.massingGroup.children.filter(
        (c): c is THREE.Mesh => c instanceof THREE.Mesh,
      );
      const massingEdges = renderer.massingGroup.children.filter(
        (c): c is THREE.LineSegments => c instanceof THREE.LineSegments,
      );
      expect(massingMeshes.length).toBe(2);
      expect(massingEdges.length).toBe(2);

      const westMesh = massingMeshes.find((m) => m.userData.siteMassingId === "neighbor-west")!;
      expect(westMesh).toBeDefined();
      westMesh.geometry.computeBoundingBox();
      const westBox = westMesh.geometry.boundingBox!;
      expect(westBox.min.x).toBeCloseTo(0, 3);
      expect(westBox.max.x).toBeCloseTo(10, 3);
      expect(westBox.min.y).toBeCloseTo(0.5, 3);
      expect(westBox.max.y).toBeCloseTo(12.5, 3);
      expect(westBox.min.z).toBeCloseTo(-8, 3);
      expect(westBox.max.z).toBeCloseTo(0, 3);
      expect((westMesh.material as THREE.MeshStandardMaterial).color.getHex()).toBe(0xc8c2b6);

      const snappedMesh = massingMeshes.find((m) => m.userData.siteMassingId === "neighbor-snapped")!;
      snappedMesh.geometry.computeBoundingBox();
      const snappedBox = snappedMesh.geometry.boundingBox!;
      expect(snappedBox.min.y).toBeCloseTo(1.75, 3);
      expect(snappedBox.max.y).toBeCloseTo(10.75, 3);

      // 3. Verify GPU-instanced scatter & terrain elevation snapping
      expect(renderer.scatterGroup.children.length).toBe(1);
      const treeHolder = renderer.scatterGroup.children[0] as THREE.Group;
      const instancedMeshes = treeHolder.children.filter(
        (c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh,
      );
      // Vegetation fallback emits trunk + canopy InstancedMeshes
      expect(instancedMeshes.length).toBe(2);
      const firstBatch = instancedMeshes[0]!;
      expect(firstBatch.count).toBe(3);

      const m0 = new THREE.Matrix4();
      const m1 = new THREE.Matrix4();
      const m2 = new THREE.Matrix4();
      firstBatch.getMatrixAt(0, m0);
      firstBatch.getMatrixAt(1, m1);
      firstBatch.getMatrixAt(2, m2);

      // Scene Y translation is element 13 of column-major Matrix4
      expect(m0.elements[13]).toBeCloseTo(1.0, 4);
      expect(m1.elements[13]).toBeCloseTo(1.5, 4);
      expect(m2.elements[13]).toBeCloseTo(3.2, 4);
      expect(m2.elements[12]).toBeCloseTo(20.0, 4);
      expect(m2.elements[14]).toBeCloseTo(-5.0, 4);

      // Every descendant object carries userData.isSiteContext = true
      renderer.group.traverse((obj) => {
        expect(obj.userData.isSiteContext).toBe(true);
      });

      renderer.dispose();
    });
  });

  it("turns a drape by its rotationDeg about its centre, keeping its true size", () => {
    const vc: SiteVisualContext = {
      imageryDrape: {
        uri: "data:image/png;base64,iVBORw0KGgo=",
        // 20 m east-west × 10 m north-south, turned a quarter: 10 m × 20 m on plan.
        boundsMm: { minX: 0, minY: 5_000, maxX: 20_000, maxY: 15_000 },
        rotationDeg: 90,
        attribution: "USDA NAIP, public domain",
      },
    };
    const renderer = new SiteContextRenderer({
      textureLoader: (_uri, onLoad) => onLoad(new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)),
    });
    withPackSet(makeTestPackSet(), () => renderer.sync(makeModelWithSiteContext(vc)));
    const mesh = renderer.imageryGroup.children[0] as THREE.Mesh;
    expect(mesh.userData.attribution).toBe("USDA NAIP, public domain");
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(10, 3);
    expect(size.z).toBeCloseTo(20, 3);
    renderer.dispose();
  });

  it("rejects unsafe imagery URIs and upgrades scatter asynchronously via prototype loader", async () => {
    const packSet = makeTestPackSet();
    let renderRequests = 0;

    const vc: SiteVisualContext = {
      imageryDrape: {
        uri: "javascript:alert(1)",
        boundsMm: { minX: 0, minY: 0, maxX: 10_000, maxY: 10_000 },
      },
      scatterGroups: [
        {
          id: "markers",
          assetId: TEST_MARKER_ASSET_ID,
          instances: [
            { x: 1_000, y: 2_000, z: 0 },
            { x: 4_000, y: 2_000, z: 500 },
          ],
        },
      ],
    };

    const model = makeModelWithSiteContext(vc);

    const protoGroup = new THREE.Group();
    const protoMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.15, 1.1, 8),
      new THREE.MeshStandardMaterial({ color: 0x334455 }),
    );
    protoMesh.position.set(0, 0.55, 0);
    protoGroup.add(protoMesh);

    const renderer = new SiteContextRenderer({
      onNeedsRender: () => {
        renderRequests += 1;
      },
      scatterPrototypeLoader: async () => protoGroup,
    });

    withPackSet(packSet, () => {
      renderer.sync(model);
    });

    // Unsafe imagery URI produced no imagery mesh
    expect(renderer.imageryGroup.children.length).toBe(0);

    // Initially renders clean fallback InstancedMesh
    const holder = renderer.scatterGroup.children[0] as THREE.Group;
    expect(holder.userData.isFallback).toBe(true);
    expect(holder.children.length).toBe(1);

    // Flush microtask queue so async prototype upgrade lands
    await Promise.resolve();
    await Promise.resolve();

    expect(holder.userData.isFallback).toBe(false);
    expect(renderRequests).toBe(1);
    const upgraded = holder.children[0] as THREE.InstancedMesh;
    expect(upgraded).toBeInstanceOf(THREE.InstancedMesh);
    expect(upgraded.count).toBe(2);
    expect(upgraded.userData.isSiteContext).toBe(true);

    // Prototype local offset (y = 0.55) is baked into instance matrices:
    // instance 0 at z=0 -> y=0.55; instance 1 at z=500mm -> y=1.05
    const mat0 = new THREE.Matrix4();
    const mat1 = new THREE.Matrix4();
    upgraded.getMatrixAt(0, mat0);
    upgraded.getMatrixAt(1, mat1);
    expect(mat0.elements[13]).toBeCloseTo(0.55, 4);
    expect(mat1.elements[13]).toBeCloseTo(1.05, 4);

    renderer.dispose();
    protoMesh.geometry.dispose();
    (protoMesh.material as THREE.Material).dispose();
  });

  it("toggles visibility cleanly, hits O(1) memoization cache, and disposes all GPU resources", () => {
    const scene = new THREE.Scene();
    const vc: SiteVisualContext = {
      imageryDrape: {
        uri: "/site/ortho.png",
        boundsMm: { minX: 0, minY: 0, maxX: 10_000, maxY: 10_000 },
      },
      surroundingMassing: [
        {
          id: "context-a",
          outline: [
            { x: 0, y: 0 },
            { x: 5_000, y: 0 },
            { x: 5_000, y: 5_000 },
            { x: 0, y: 5_000 },
          ],
          baseElevationMm: 0,
          heightMm: 8_000,
        },
      ],
      scatterGroups: [
        {
          id: "posts",
          assetId: "unknown.placeholder",
          instances: [{ x: 2_000, y: 2_000, z: 0 }],
        },
      ],
    };

    const model1 = makeModelWithSiteContext(vc);
    const fakeTexture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);

    const renderer = new SiteContextRenderer({
      textureLoader: (_uri, onLoad) => onLoad(fakeTexture),
    });
    scene.add(renderer.group);

    // Initial build
    expect(renderer.sync(model1)).toBe(true);
    expect(renderer.getRebuildCount()).toBe(1);

    const initialMassingRef = renderer.massingGroup.children[0];
    const initialScatterRef = renderer.scatterGroup.children[0];

    // Visibility toggles update sub-groups without rebuilding
    renderer.setVisibility({ imagery: false, massing: true, scatter: false });
    expect(renderer.imageryGroup.visible).toBe(false);
    expect(renderer.massingGroup.visible).toBe(true);
    expect(renderer.scatterGroup.visible).toBe(false);
    expect(renderer.getVisibility()).toEqual({ terrain: true, imagery: false, massing: true, scatter: false });
    expect(renderer.getRebuildCount()).toBe(1);

    renderer.setVisibility({ scatter: true });
    expect(renderer.scatterGroup.visible).toBe(true);
    expect(renderer.imageryGroup.visible).toBe(false);

    // O(1) cache hit on identical visualContext reference
    expect(renderer.sync(model1)).toBe(false);
    expect(renderer.getRebuildCount()).toBe(1);
    expect(renderer.massingGroup.children[0]).toBe(initialMassingRef);
    expect(renderer.scatterGroup.children[0]).toBe(initialScatterRef);

    // Fingerprint cache hit on structurally identical cloned visualContext
    const clonedVc: SiteVisualContext = {
      imageryDrape: {
        uri: "/site/ortho.png",
        boundsMm: { minX: 0, minY: 0, maxX: 10_000, maxY: 10_000 },
      },
      surroundingMassing: [
        {
          id: "context-a",
          outline: [
            { x: 0, y: 0 },
            { x: 5_000, y: 0 },
            { x: 5_000, y: 5_000 },
            { x: 0, y: 5_000 },
          ],
          baseElevationMm: 0,
          heightMm: 8_000,
        },
      ],
      scatterGroups: [
        {
          id: "posts",
          assetId: "unknown.placeholder",
          instances: [{ x: 2_000, y: 2_000, z: 0 }],
        },
      ],
    };
    const modelClone = makeModelWithSiteContext(clonedVc);
    expect(renderer.sync(modelClone)).toBe(false);
    expect(renderer.getRebuildCount()).toBe(1);

    // Track GPU disposal across geometries, materials, and owned texture
    let disposedGeometries = 0;
    let disposedMaterials = 0;
    let disposedTextures = 0;

    renderer.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        const geo = obj.geometry;
        const origGeoDispose = geo.dispose.bind(geo);
        geo.dispose = () => {
          disposedGeometries += 1;
          origGeoDispose();
        };
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          const origMatDispose = m.dispose.bind(m);
          m.dispose = () => {
            disposedMaterials += 1;
            origMatDispose();
          };
        }
      }
    });
    const origTexDispose = fakeTexture.dispose.bind(fakeTexture);
    fakeTexture.dispose = () => {
      disposedTextures += 1;
      origTexDispose();
    };

    renderer.dispose();
    expect(renderer.isDisposed()).toBe(true);
    expect(disposedGeometries).toBeGreaterThanOrEqual(4); // imagery + massing + edges + scatter
    expect(disposedMaterials).toBeGreaterThanOrEqual(4);
    expect(disposedTextures).toBe(1);
    expect(renderer.imageryGroup.children.length).toBe(0);
    expect(renderer.massingGroup.children.length).toBe(0);
    expect(renderer.scatterGroup.children.length).toBe(0);
    expect(renderer.group.parent).toBeNull();

    // Idempotent dispose and safe no-op sync after disposal
    expect(() => renderer.dispose()).not.toThrow();
    expect(renderer.sync(model1)).toBe(false);
  });

  it("ColliderSpatialIndex indexes per-instance world bounds for InstancedMesh walls far from origin", () => {
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshStandardMaterial({ color: 0xcccccc });
    const instanced = new THREE.InstancedMesh(unitBox, mat, 1);
    // Place a 6m-wide, 3m-tall, 0.3m-thick wall at world (25, 1.5, -18), far outside cell (0,0)
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(25, 1.5, -18),
      new THREE.Quaternion(),
      new THREE.Vector3(6, 3, 0.3),
    );
    instanced.setMatrixAt(0, m);
    instanced.instanceMatrix.needsUpdate = true;

    const root = new THREE.Group();
    root.add(instanced);

    const index = new ColliderSpatialIndex();
    index.rebuild([root]);
    expect(index.size()).toBeGreaterThan(0);

    // Player standing 0.5m in front of the instanced wall trying to walk 1.5m straight through it
    const origin = new THREE.Vector3(25, 1.5, -17.35);
    const desired = new THREE.Vector3(0, 0, -1.5);
    const resolved = resolveHorizontalSlide(origin, desired, [root], 0.32, index);

    // Must stop before the wall face at z = -17.85 (plus 0.32m clearance -> z >= -17.53)
    expect(origin.z + resolved.z).toBeGreaterThanOrEqual(-17.6);
    expect(Math.abs(resolved.z)).toBeLessThan(0.35);

    unitBox.dispose();
    mat.dispose();
    instanced.dispose();
  });
});

describe("enclosed-interior lighting & ladder cable tray geometry", () => {
  it("keeps windowless interior rooms lit independently of outdoor night/dusk solar drops", () => {
    const levelId = asElementId("L1");
    const spaceId = asElementId("sp-dc-hall");
    const model: ModelState = {
      modelId: "test-enclosure",
      revision: 1 as never,
      settings: DEFAULT_SETTINGS,
      connections: [],
      elements: {
        [levelId]: {
          id: levelId,
          kind: "level",
          name: "Level 1",
          elevationMm: 0,
          version: 1,
          partition: GLOBAL_PARTITION,
        } as unknown as BimElement,
        [spaceId]: {
          id: spaceId,
          kind: "space",
          levelId,
          name: "Data Hall 101",
          number: "101",
          bounds: {
            kind: "outline",
            outline: [
              { x: 0, y: 0 },
              { x: 10_000, y: 0 },
              { x: 10_000, y: 8_000 },
              { x: 0, y: 8_000 },
            ],
          },
          ceilingHeightMm: 4_000,
          version: 1,
          partition: GLOBAL_PARTITION,
        } as unknown as BimElement,
      },
    };

    const insidePos = kernelToScene(5_000, 4_000, 1_700);
    const outsidePos = kernelToScene(20_000, 4_000, 1_700);

    const inside = detectCameraInteriorEnclosure(model, insidePos);
    expect(inside.enclosed).toBe(true);
    expect(inside.windowless).toBe(true);
    expect(inside.spaceId).toBe("sp-dc-hall");

    const outside = detectCameraInteriorEnclosure(model, outsidePos);
    expect(outside.enclosed).toBe(false);

    const nightCfg = SCENE_LIGHTING_PRESETS.night;
    const adjustedInside = applyInteriorEnclosureLighting(nightCfg, inside);
    expect(adjustedInside.hemiIntensity).toBeGreaterThanOrEqual(0.62);
    expect(adjustedInside.fillIntensity).toBeGreaterThanOrEqual(0.42);
    expect(adjustedInside.envIntensity).toBeGreaterThanOrEqual(0.45);
    expect(adjustedInside.sunIntensity).toBeLessThanOrEqual(0.12);
    expect(adjustedInside.emitterFactor).toBeGreaterThanOrEqual(1.25);

    const adjustedOutside = applyInteriorEnclosureLighting(nightCfg, outside);
    expect(adjustedOutside).toEqual(nightCfg);
  });

  it("emits side rails + 300mm cross rungs for open ladder cable tray and flanged housing for busway", () => {
    const trayEl = {
      id: asElementId("tray-1"),
      kind: "run_segment",
      domain: "profile",
      levelId: asElementId("L1"),
      start: { x: 0, y: 0, z: 3_000 },
      end: { x: 3_000, y: 0, z: 3_000 },
      size: { shape: "rect", width: 450, height: 100, openWallMm: 15 },
      links: {},
      version: 1,
      partition: GLOBAL_PARTITION,
    } as never;
    const traySolids = buildProfileRunSolids(
      trayEl,
      { x: 0, y: 0, z: 3_000 },
      { x: 3_000, y: 0, z: 3_000 },
      0,
      "electrical",
      "electrical.cable_tray_aluminum",
    );
    // 2 side rails + ~10 cross rungs spaced every 300mm across 3000mm
    expect(traySolids.length).toBeGreaterThanOrEqual(10);
    expect(traySolids.every((s) => s.materialId === "electrical.cable_tray_aluminum")).toBe(true);

    const buswayEl = {
      id: asElementId("busway-1"),
      kind: "run_segment",
      domain: "profile",
      levelId: asElementId("L1"),
      start: { x: 0, y: 2_000, z: 3_200 },
      end: { x: 3_000, y: 2_000, z: 3_200 },
      size: { shape: "rect", width: 220, height: 140 },
      links: {},
      version: 1,
      partition: GLOBAL_PARTITION,
    } as never;
    const buswaySolids = buildProfileRunSolids(
      buswayEl,
      { x: 0, y: 2_000, z: 3_200 },
      { x: 3_000, y: 2_000, z: 3_200 },
      0,
      "electrical",
      "electrical.switchgear_ansi61",
    );
    // Main housing + top & bottom cooling-fin flanges
    expect(buswaySolids.length).toBe(3);
    expect(buswaySolids.every((s) => s.materialId === "electrical.switchgear_ansi61")).toBe(true);
  });

  test("atmosphereStateFromView and viewAtmosphereFromState round-trip persisted ViewAtmosphere (#902)", async () => {
    const { atmosphereStateFromView, viewAtmosphereFromState } = await import("../src/view-atmosphere-sync");
    const restored = atmosphereStateFromView({
      lightingPreset: "dusk",
      useSolarTime: true,
      localTimeHours: 19.25,
      dayOfYear: 172,
      hdriMode: "golden_hour",
      hdriIntensity: 1.3,
      hdriRotationDeg: 45,
      hdriAsBackground: true,
      exposureOffset: 0.2,
      emitterDimmer: 1.5,
      emitterColorTempK: 2700,
      interiorSpotShadows: false,
      siteContext: { terrain: true, imagery: false, massing: true, scatter: false },
    });
    expect(restored.preset).toBe("evening");
    expect(restored.useSolarTime).toBe(true);
    expect(restored.localTimeHours).toBe(19.25);
    expect(restored.hdriMode).toBe("golden_hour");
    expect(restored.hdriAsBackground).toBe(true);
    expect(restored.exposureOffset).toBe(0.2);
    expect(restored.emitterColorTempK).toBe(2700);
    expect(restored.siteContext.imagery).toBe(false);
    expect(restored.siteContext.scatter).toBe(false);

    const persisted = viewAtmosphereFromState(restored);
    expect(persisted.lightingPreset).toBe("evening");
    expect(persisted.useSolarTime).toBe(true);
    expect(persisted.localTimeHours).toBe(19.25);
    expect(persisted.hdriMode).toBe("golden_hour");
    expect(persisted.exposureOffset).toBe(0.2);
    expect(persisted.siteContext).toEqual({ terrain: true, imagery: false, massing: true, scatter: false });
  });
});
