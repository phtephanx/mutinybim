/**
 * @jest-environment node
 *
 * Comprehensive unit tests for the script-first `rendering` kit (`kit-rendering.ts`):
 * PBR material listing/filtering/lookup, validated single- and multi-face material assignment,
 * glTF/GLB `visualAsset` attachment preserving parametric fallback geometry & connectors,
 * realistic 3D perspective & room/space walkthrough preset views, and GLB mesh export summary.
 */
import {
  DEFAULT_SETTINGS,
  ELEMENTS_CORE_FEATURE,
  ELEMENTS_CREATE_FEATURE,
  GEOMETRY_SOLID_PROGRAM_2_FEATURE,
  MATERIAL_BOTTOM_ID_KEY,
  MATERIAL_EXTERIOR_ID_KEY,
  MATERIAL_ID_KEY,
  MATERIAL_INTERIOR_ID_KEY,
  MATERIAL_POINT,
  MATERIAL_TOP_ID_KEY,
  WALLS_TOP_CONSTRAINT_FEATURE,
  asRevision,
  executeCommand,
  generateSyntheticSiteContextBundle,
  layerSetIn,
  materialLayerSetCatalogue,
  materialLayerSetRowProblems,
  resolveElementFaceMaterials,
  resolveElementMaterialUvTransform,
  resolveElementPlanarReflection,
  siteOf,
  withUpgradePolicy,
  type ModelState,
  type PartTypeElement,
  type Revision,
  type Slab,
  type ViewElement,
  type Wall,
} from "@permitzip/bim-kernel";
import {
  PackSet,
  contribute,
  definePack,
  installedFirstPartyPacks,
  type Pack,
} from "@permitzip/bim-kernel/packs";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { PROTOCOL_FEATURES } from "@permitzip/bim-sync";
import {
  ScriptRunError,
  building,
  defineScript,
  documents,
  parts,
  runScript,
  sliceModel,
  units,
  type ScriptOutput,
} from "../src";
import {
  MATERIAL_EXTERIOR_SIDE_KEY,
  rendering,
  type GlbExportSummary,
  type GlbExportSummaryWithoutBase64,
  type RenderingMaterialInfo,
} from "../src/kit-rendering";

const FEATURES = [
  ELEMENTS_CORE_FEATURE,
  ELEMENTS_CREATE_FEATURE,
  GEOMETRY_SOLID_PROGRAM_2_FEATURE,
  WALLS_TOP_CONSTRAINT_FEATURE,
] as const;

function emptyModel(modelId = "rendering-kit-test"): ModelState {
  return {
    modelId,
    revision: asRevision(0),
    elements: {},
    connections: [],
    settings: DEFAULT_SETTINGS,
  };
}

function applyOutput(initial: ModelState, output: ScriptOutput): ModelState {
  if (output.kind !== "edits") {
    throw new Error(`Expected edits output, got ${output.kind}`);
  }
  let model = initial;
  withUpgradePolicy(
    () => true,
    () => {
      for (const batch of output.batches) {
        for (const cmd of batch.commands) {
          const res = executeCommand(model, cmd);
          if (!res.ok) {
            throw new Error(`Command ${cmd.type} failed: ${res.error.message}`);
          }
          model = { ...res.model, revision: (model.revision + 1) as Revision };
        }
      }
    },
  );
  return model;
}

describe("bim-script rendering kit", () => {
  beforeAll(() => {
    installFirstPartyAddOns();
  });

  describe("materials() and material()", () => {
    it("persists project water properties and reads them back from a fresh script slice", async () => {
      const model = emptyModel();
      const spec = {
        id: "project.blue", name: "Blue", color: "#3b84ce", pattern: "water", surfaceHatch: "water",
        ripples: "agitated", supportsPlacement: false, ior: 1.33, transmission: 0.75,
      } as const;
      const create = defineScript({
        kind: "layout", reads: { levels: true }, parameters: {},
        run(ctx) { rendering.defineMaterial(ctx, spec); },
      });
      const features = [...FEATURES, ...Object.values(PROTOCOL_FEATURES)];
      const out = await runScript(create, {
        slice: sliceModel(model, create.manifest.reads, [], features), values: {}, scriptHash: "sha256:project-water",
      });
      const saved = applyOutput(model, out);
      const read = defineScript({
        kind: "layout", reads: { levels: true }, parameters: {},
        run(ctx) { ctx.report("Water", rendering.materials(ctx, { pattern: "water", query: "project.blue" })); },
      });
      const result = await runScript(read, {
        slice: sliceModel(saved, read.manifest.reads, [], features), values: {}, scriptHash: "sha256:read-project-water",
      });
      expect(result.report?.[0]?.value).toMatchObject([{
        id: "project.blue", project: true, pattern: "water", ripples: "agitated", supportsPlacement: false,
        ior: 1.33, transmission: 0.75,
      }]);
    });

    it("lists registered PBR materials, filters by pattern and query, and exposes full PBR + texture fields", async () => {
      const customPack: Pack = definePack(
        {
          id: "testpbr",
          version: "1.0.0",
          name: "Test PBR Pack",
          kernel: "*",
        },
        [
          contribute(MATERIAL_POINT, [
            {
              id: "testpbr.velvet_drape",
              name: "Acoustic Velvet Drape",
              category: "textile",
              color: "#523249",
              roughness: 0.92,
              metalness: 0,
              pattern: "fabric",
              sheen: 0.85,
              sheenColor: "#d9b3cc",
              emissive: "#120810",
              emissiveIntensity: 0.15,
              clearcoat: 0.05,
              clearcoatRoughness: 0.4,
              ior: 1.48,
              transmission: 0.02,
              textures: {
                albedo: "https://cdn.example.com/textures/velvet_albedo.png",
                normal: "https://cdn.example.com/textures/velvet_normal.png",
                roughness: "https://cdn.example.com/textures/velvet_rough.png",
                tileWidthMm: 600,
                tileHeightMm: 600,
                normalScale: 1.2,
              },
            },
          ]),
        ],
      );
      const packs = PackSet.create([...installedFirstPartyPacks(), customPack]);

      const script = defineScript({
        kind: "layout",
        reads: {},
        parameters: {},
        run(ctx) {
          const r = rendering(ctx);
          ctx.report("allCount", r.materials().length);
          ctx.report("glass", r.materials({ pattern: "glass" }));
          ctx.report("oakQuery", r.materials({ pattern: "wood", query: "oak" }));
          ctx.report("velvet", r.material("testpbr.velvet_drape"));
          ctx.report("clearGlazing", r.material("architecture.clear_glazing"));
          ctx.report("missing", r.material("nonexistent.material_xyz"));
        },
      });

      const out = await runScript(script, {
        slice: sliceModel(emptyModel(), script.manifest.reads, [], [...FEATURES]),
        values: {},
        scriptHash: "sha256:rendering-materials",
        packs,
      });

      expect(out.kind).toBe("edits");
      const reports = new Map((out.report ?? []).map((entry) => [entry.label, entry.value]));

      expect(Number(reports.get("allCount"))).toBeGreaterThan(10);

      const glassList = reports.get("glass") as RenderingMaterialInfo[];
      expect(glassList.length).toBeGreaterThanOrEqual(1);
      expect(glassList.every((m) => m.pattern === "glass")).toBe(true);

      const oakList = reports.get("oakQuery") as RenderingMaterialInfo[];
      expect(oakList.some((m) => m.id === "architecture.wood_oak" && m.clearcoat === 0.22 && m.clearcoatRoughness === 0.32)).toBe(true);

      const glazing = reports.get("clearGlazing") as RenderingMaterialInfo;
      expect(glazing).toMatchObject({
        id: "architecture.clear_glazing",
        ior: 1.52,
        transmission: 0.78,
        opacity: 0.32,
        pattern: "glass",
      });

      const velvet = reports.get("velvet") as RenderingMaterialInfo;
      expect(velvet).toMatchObject({
        id: "testpbr.velvet_drape",
        pattern: "fabric",
        sheen: 0.85,
        sheenColor: "#d9b3cc",
        emissive: "#120810",
        emissiveIntensity: 0.15,
        clearcoat: 0.05,
        clearcoatRoughness: 0.4,
        ior: 1.48,
        transmission: 0.02,
        textures: {
          albedo: "https://cdn.example.com/textures/velvet_albedo.png",
          normal: "https://cdn.example.com/textures/velvet_normal.png",
          roughness: "https://cdn.example.com/textures/velvet_rough.png",
          tileWidthMm: 600,
          tileHeightMm: 600,
          normalScale: 1.2,
        },
      });

      expect(reports.get("missing")).toBeNull();
    });
  });

  describe("setMaterial() and setFaceMaterials()", () => {
    it("assigns primary and per-face materials cleanly and resolves via resolveElementFaceMaterials", async () => {
      const script = defineScript({
        kind: "layout",
        reads: { levels: true, kinds: ["wall", "slab"] },
        parameters: {},
        run(ctx) {
          const r = rendering(ctx);
          const l1 = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.m(0) });
          const walls = building.walls(ctx, {
            id: "w",
            level: l1,
            points: [
              { x: units.m(0), y: units.m(0) },
              { x: units.m(6), y: units.m(0) },
              { x: units.m(6), y: units.m(4) },
              { x: units.m(0), y: units.m(4) },
            ],
            closed: true,
            thickness: units.mm(200),
            height: units.m(3),
          });
          const slabId = building.floor(ctx, {
            id: "slab-1",
            level: l1,
            points: [
              { x: units.m(0), y: units.m(0) },
              { x: units.m(6), y: units.m(0) },
              { x: units.m(6), y: units.m(4) },
              { x: units.m(0), y: units.m(4) },
            ],
            thickness: units.mm(150),
          });

          r.setMaterial([walls.element(2), walls.element(3)], "architecture.cmu_concrete");
          r.setFaceMaterials(walls.element(1), {
            primary: "architecture.cmu_concrete",
            exterior: "architecture.brick_red",
            interior: "architecture.gypsum_partition",
            exteriorSide: "right",
          });
          r.setFaceMaterials(slabId, {
            primary: "architecture.concrete_slab",
            top: "architecture.wood_oak",
            bottom: "architecture.gypsum_partition",
          });
        },
      });

      const base = emptyModel("materials-assign");
      const out = await runScript(script, {
        slice: sliceModel(base, script.manifest.reads, [], [...FEATURES]),
        values: {},
        scriptHash: "sha256:rendering-set-materials",
      });
      const model = applyOutput(base, out);

      const wall1 = model.elements["w-1"] as Wall;
      const wall2 = model.elements["w-2"] as Wall;
      const wall3 = model.elements["w-3"] as Wall;
      const slab1 = model.elements["slab-1"] as Slab;

      expect(wall2.values?.[MATERIAL_ID_KEY]).toBe("architecture.cmu_concrete");
      expect(wall3.values?.[MATERIAL_ID_KEY]).toBe("architecture.cmu_concrete");

      expect(wall1.values).toMatchObject({
        [MATERIAL_ID_KEY]: "architecture.cmu_concrete",
        [MATERIAL_EXTERIOR_ID_KEY]: "architecture.brick_red",
        [MATERIAL_INTERIOR_ID_KEY]: "architecture.gypsum_partition",
        [MATERIAL_EXTERIOR_SIDE_KEY]: "right",
      });

      expect(slab1.values).toMatchObject({
        [MATERIAL_ID_KEY]: "architecture.concrete_slab",
        [MATERIAL_TOP_ID_KEY]: "architecture.wood_oak",
        [MATERIAL_BOTTOM_ID_KEY]: "architecture.gypsum_partition",
      });

      const wallFaces = resolveElementFaceMaterials(model, wall1);
      expect(wallFaces.primary?.id).toBe("architecture.cmu_concrete");
      expect(wallFaces.exterior?.id).toBe("architecture.brick_red");
      expect(wallFaces.interior?.id).toBe("architecture.gypsum_partition");

      const slabFaces = resolveElementFaceMaterials(model, slab1);
      expect(slabFaces.top?.id).toBe("architecture.wood_oak");
      expect(slabFaces.bottom?.id).toBe("architecture.gypsum_partition");
    });

    it("refuses unknown material ids with ScriptRunError and helpful suggestions", async () => {
      const badSingle = defineScript({
        kind: "layout",
        reads: { levels: true, kinds: ["wall"] },
        parameters: {},
        run(ctx) {
          const l1 = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.m(0) });
          const w = building.wall(ctx, {
            id: "w-1",
            level: l1,
            from: { x: units.m(0), y: units.m(0) },
            to: { x: units.m(4), y: units.m(0) },
            thickness: units.mm(200),
            height: units.m(3),
          });
          rendering(ctx).setMaterial(w, "architecture.brick_nonexistent");
        },
      });

      await expect(
        runScript(badSingle, {
          slice: sliceModel(emptyModel(), badSingle.manifest.reads, [], [...FEATURES]),
          values: {},
          scriptHash: "sha256:bad-single-material",
        }),
      ).rejects.toThrow(ScriptRunError);

      await expect(
        runScript(badSingle, {
          slice: sliceModel(emptyModel(), badSingle.manifest.reads, [], [...FEATURES]),
          values: {},
          scriptHash: "sha256:bad-single-material",
        }),
      ).rejects.toThrow(/architecture\.brick_red/);

      const badFace = defineScript({
        kind: "layout",
        reads: { levels: true, kinds: ["wall"] },
        parameters: {},
        run(ctx) {
          const l1 = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.m(0) });
          const w = building.wall(ctx, {
            id: "w-1",
            level: l1,
            from: { x: units.m(0), y: units.m(0) },
            to: { x: units.m(4), y: units.m(0) },
            thickness: units.mm(200),
            height: units.m(3),
          });
          rendering(ctx).setFaceMaterials(w, {
            exterior: "architecture.brick_red",
            interior: "architecture.totally_fake_gypsum",
          });
        },
      });

      await expect(
        runScript(badFace, {
          slice: sliceModel(emptyModel(), badFace.manifest.reads, [], [...FEATURES]),
          values: {},
          scriptHash: "sha256:bad-face-material",
        }),
      ).rejects.toThrow(/Unknown material "architecture\.totally_fake_gypsum"/);
    });
  });

  describe("attachVisualAsset()", () => {
    it("validates and attaches a glTF/GLB visualAsset while keeping connectors, params, and fallback geometry intact", async () => {
      const partTypeId = "custom.pendant_lamp";
      const script = defineScript({
        kind: "layout",
        reads: { kinds: ["part_type"] },
        parameters: {},
        run(ctx) {
          const builder = parts.part("Pendant Lamp", { type: "48in Linear", category: "lighting_fixture" });
          builder.param("wattage", { label: "Wattage", value: 36 });
          builder.instanceParam("dimming_pct", { label: "Dimming Level", kind: "number", default: 100 });
          builder.box({ length: units.mm(1200), width: units.mm(100), height: units.mm(80) });
          builder.connector("top", {
            id: "power_in",
            label: "Power In",
            domain: "electrical",
            systemKind: "power",
            shape: "none",
            voltage: 120,
            poles: 1,
          });
          const def = builder.build();
          ctx.edit({
            type: "save_part_types",
            types: [{ typeId: partTypeId, definition: def }],
          });

          rendering(ctx).attachVisualAsset(partTypeId, {
            uri: "https://assets.mutinybim.com/fixtures/pendant-48.glb",
            scale: 1.0,
            offsetMm: [0, 0, -40],
            rotationDeg: [0, 0, 90],
            castShadow: true,
            receiveShadow: false,
          });
        },
      });

      const base = emptyModel("visual-asset-roundtrip");
      const out = await runScript(script, {
        slice: sliceModel(base, script.manifest.reads, [], [...FEATURES]),
        values: {},
        scriptHash: "sha256:attach-visual-asset",
      });
      const model = applyOutput(base, out);

      const saved = model.elements[partTypeId] as PartTypeElement | undefined;
      expect(saved?.kind).toBe("part_type");
      expect(saved?.definition.visualAsset).toEqual({
        format: "glb",
        uri: "https://assets.mutinybim.com/fixtures/pendant-48.glb",
        scale: 1,
        offsetMm: [0, 0, -40],
        rotationDeg: [0, 0, 90],
      });
      // Parametric fallback geometry/model, params, and connectors stay intact.
      expect(saved?.definition.model).toBeDefined();
      expect(saved?.definition.connectors.map((c) => c.id)).toEqual(["power_in"]);
      expect(saved?.definition.typeValues.wattage).toBe(36);
      expect(saved?.definition.instanceParams.map((p) => p.name)).toEqual(["dimming_pct"]);
    });

    it("infers gltf format for .gltf / data:model/gltf+json URIs and refuses invalid URIs or missing part types", async () => {
      const partTypeId = "custom.stool";
      const gltfScript = defineScript({
        kind: "layout",
        reads: { kinds: ["part_type"] },
        parameters: {},
        run(ctx) {
          const b = parts.part("Bar Stool", { type: "Oak", category: "generic" });
          b.box({ length: units.mm(400), width: units.mm(400), height: units.mm(750) });
          ctx.edit({ type: "save_part_types", types: [{ typeId: partTypeId, definition: b.build() }] });
          rendering(ctx).attachVisualAsset(partTypeId, {
            uri: "https://assets.mutinybim.com/furniture/stool.gltf?v=2",
          });
        },
      });

      const base = emptyModel("gltf-infer");
      const gltfOut = await runScript(gltfScript, {
        slice: sliceModel(base, gltfScript.manifest.reads, [], [...FEATURES]),
        values: {},
        scriptHash: "sha256:attach-gltf-infer",
      });
      const gltfModel = applyOutput(base, gltfOut);
      expect((gltfModel.elements[partTypeId] as PartTypeElement).definition.visualAsset?.format).toBe("gltf");

      const insecureUriScript = defineScript({
        kind: "layout",
        reads: { kinds: ["part_type"] },
        parameters: {},
        run(ctx) {
          const b = parts.part("Bad Asset Part", { type: "Std", category: "generic" });
          b.box({ length: units.mm(300), width: units.mm(300), height: units.mm(300) });
          ctx.edit({ type: "save_part_types", types: [{ typeId: "custom.bad", definition: b.build() }] });
          rendering(ctx).attachVisualAsset("custom.bad", {
            uri: "http://insecure.example.com/model.glb",
          });
        },
      });

      await expect(
        runScript(insecureUriScript, {
          slice: sliceModel(emptyModel(), insecureUriScript.manifest.reads, [], [...FEATURES]),
          values: {},
          scriptHash: "sha256:attach-bad-uri",
        }),
      ).rejects.toThrow(/Invalid visualAsset/);

      const missingPartScript = defineScript({
        kind: "layout",
        reads: { kinds: ["part_type"] },
        parameters: {},
        run(ctx) {
          rendering(ctx).attachVisualAsset("does.not.exist", {
            uri: "https://assets.mutinybim.com/ok.glb",
          });
        },
      });

      await expect(
        runScript(missingPartScript, {
          slice: sliceModel(emptyModel(), missingPartScript.manifest.reads, [], [...FEATURES]),
          values: {},
          scriptHash: "sha256:attach-missing-part",
        }),
      ).rejects.toThrow(/was not found/);
    });
  });

  describe("realisticView() and walkthroughPreset()", () => {
    it("creates a saved realistic perspective 3D view and computes room/space eye-level walkthrough presets", async () => {
      const script = defineScript({
        kind: "layout",
        reads: { levels: true, kinds: ["wall", "room", "space", "view"] },
        parameters: {},
        run(ctx) {
          const r = rendering(ctx);
          const l1 = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.m(0) });
          const l2 = building.level(ctx, { id: "L2", name: "Level 2", elevation: units.m(4) });

          const roomId = building.room(ctx, {
            id: "rm-lobby",
            level: l1,
            number: "101",
            name: "Lobby",
            outline: [
              { x: units.m(0), y: units.m(0) },
              { x: units.m(10), y: units.m(0) },
              { x: units.m(10), y: units.m(6) },
              { x: units.m(0), y: units.m(6) },
            ],
          });

          const spaceId = building.space(ctx, {
            id: "sp-studio",
            level: l2,
            number: "201",
            name: "Design Studio",
            outline: [
              { x: units.m(2), y: units.m(2) },
              { x: units.m(8), y: units.m(2) },
              { x: units.m(8), y: units.m(8) },
              { x: units.m(2), y: units.m(8) },
            ],
          });

          const heroId = r.realisticView({
            id: "v-hero",
            name: "Hero Perspective",
            eye: [units.m(-4), units.m(-5), units.m(3)],
            target: [units.m(5), units.m(3), units.m(1.5)],
            fovDeg: 52,
            lightingPreset: "afternoon",
            level: l1,
            discipline: "architecture",
          });

          const lobbyWalkId = r.walkthroughPreset({
            id: "v-walk-lobby",
            roomName: "Lobby",
            lookDirectionDeg: 0,
            lightingPreset: "morning",
          });

          const studioWalkId = r.walkthroughPreset({
            id: "v-walk-studio",
            roomId: spaceId,
            name: "Studio North Look",
            eyeHeight: units.m(1.75),
            walkProfile: { bands: [units.mm(50), units.m(1.1)], maxStep: units.mm(13) },
            lookDirectionDeg: 90,
          });

          ctx.report("ids", { roomId, spaceId, heroId, lobbyWalkId, studioWalkId });
        },
      });

      const base = emptyModel("realistic-views");
      const out = await runScript(script, {
        slice: sliceModel(base, script.manifest.reads, [], [...FEATURES]),
        values: {},
        scriptHash: "sha256:realistic-views",
      });
      const model = applyOutput(base, out);

      const hero = model.elements["v-hero"] as ViewElement;
      expect(hero.kind).toBe("view");
      expect(hero.viewType).toBe("three_d");
      expect(hero.name).toBe("Hero Perspective");
      expect(hero.props?.visualStyle).toBe("realistic");
      expect(hero.props?.projection).toBe("perspective");
      expect(hero.props?.level).toBe("Level 1");
      expect(hero.props?.discipline).toBe("architecture");
      expect(hero.props?.camera3d?.eye).toEqual({ x: -4000, y: -5000, z: 3000 });
      expect(hero.props?.camera3d?.target).toEqual({ x: 5000, y: 3000, z: 1500 });
      expect(hero.props?.camera3d?.fovDeg).toBe(52);

      const lobbyWalk = model.elements["v-walk-lobby"] as ViewElement;
      expect(lobbyWalk.viewType).toBe("three_d");
      expect(lobbyWalk.name).toBe("Walkthrough - 101 Lobby");
      expect(lobbyWalk.props?.visualStyle).toBe("realistic");
      expect(lobbyWalk.props?.projection).toBe("perspective");
      // Centered in [0..10m] x [0..6m] => (5000, 3000), default eye height 1.68 m => z = 1680 mm.
      expect(lobbyWalk.props?.camera3d?.eye).toEqual({ x: 5000, y: 3000, z: 1680 });
      expect(lobbyWalk.props?.camera3d?.target.x).toBeGreaterThan(5000);
      expect(lobbyWalk.props?.camera3d?.target.y).toBeCloseTo(3000, 3);
      expect(lobbyWalk.props?.camera3d?.target.z).toBe(1680);

      const studioWalk = model.elements["v-walk-studio"] as ViewElement;
      expect(lobbyWalk.props?.walkProfile).toBeUndefined();
      expect(studioWalk.props?.walkProfile).toEqual({ eyeHeightMm: 1750, bandsMm: [50, 1100], maxStepMm: 13 });
      expect(studioWalk.name).toBe("Studio North Look");
      expect(studioWalk.props?.visualStyle).toBe("realistic");
      expect(studioWalk.props?.level).toBe("Level 2");
      // Centered in [2..8m] x [2..8m] => (5000, 5000) on Level 2 (4000 mm) + 1.75 m => z = 5750 mm.
      expect(studioWalk.props?.camera3d?.eye).toEqual({ x: 5000, y: 5000, z: 5750 });
      // Looking 90 deg (+Y North)
      expect(studioWalk.props?.camera3d?.target.x).toBeCloseTo(5000, 3);
      expect(studioWalk.props?.camera3d?.target.y).toBeGreaterThan(5000);
      expect(studioWalk.props?.camera3d?.target.z).toBe(5750);
    });

    it("refuses degenerate realisticView cameras and missing walkthrough rooms", async () => {
      const samePoint = defineScript({
        kind: "layout",
        reads: {},
        parameters: {},
        run(ctx) {
          rendering(ctx).realisticView({
            name: "Bad Camera",
            eye: [units.m(1), units.m(1), units.m(1.7)],
            target: [units.m(1), units.m(1), units.m(1.7)],
          });
        },
      });

      await expect(
        runScript(samePoint, {
          slice: sliceModel(emptyModel(), samePoint.manifest.reads, [], [...FEATURES]),
          values: {},
          scriptHash: "sha256:bad-cam",
        }),
      ).rejects.toThrow(ScriptRunError);

      const missingRoom = defineScript({
        kind: "layout",
        reads: { kinds: ["room", "space"] },
        parameters: {},
        run(ctx) {
          rendering(ctx).walkthroughPreset({ roomName: "Nonexistent Room" });
        },
      });

      await expect(
        runScript(missingRoom, {
          slice: sliceModel(emptyModel(), missingRoom.manifest.reads, [], [...FEATURES]),
          values: {},
          scriptHash: "sha256:missing-room",
        }),
      ).rejects.toThrow(/No room or space named "Nonexistent Room"/);
    });
  });

  describe("exportGlbSummary()", () => {
    it("builds ExportMeshScene and writes valid binary GLB with glTF magic header and base64 cap controls", async () => {
      const script = defineScript({
        kind: "layout",
        reads: { levels: true, kinds: ["wall", "slab"] },
        parameters: {},
        run(ctx) {
          const r = rendering(ctx);
          const l1 = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.m(0) });
          const walls = building.walls(ctx, {
            id: "w",
            level: l1,
            points: [
              { x: units.m(0), y: units.m(0) },
              { x: units.m(5), y: units.m(0) },
              { x: units.m(5), y: units.m(4) },
              { x: units.m(0), y: units.m(4) },
            ],
            closed: true,
            thickness: units.mm(200),
            height: units.m(3),
          });
          const slabId = building.floor(ctx, {
            id: "slab-1",
            level: l1,
            points: [
              { x: units.m(0), y: units.m(0) },
              { x: units.m(5), y: units.m(0) },
              { x: units.m(5), y: units.m(4) },
              { x: units.m(0), y: units.m(4) },
            ],
            thickness: units.mm(150),
          });

          r.setMaterial([walls.element(1), walls.element(2), walls.element(3), walls.element(4)], "architecture.brick_red");
          r.setMaterial(slabId, "architecture.concrete_slab");

          const full = r.exportGlbSummary({ detail: "coarse" });
          const capped = r.exportGlbSummary({ detail: "coarse", maxBase64Chars: 64 });
          const noB64 = r.exportGlbSummary({ detail: "coarse", includeBase64: false });

          ctx.report("full", full);
          ctx.report("capped", capped);
          ctx.report("noB64", noB64);
        },
      });

      const out = await runScript(script, {
        slice: sliceModel(emptyModel("glb-export"), script.manifest.reads, [], [...FEATURES]),
        values: {},
        scriptHash: "sha256:rendering-export-glb",
      });

      expect(out.kind).toBe("edits");
      const reports = new Map((out.report ?? []).map((entry) => [entry.label, entry.value]));

      const full = reports.get("full") as GlbExportSummary;
      expect(full.bytes).toBeGreaterThan(200);
      expect(full.nodeCount).toBe(5); // 4 walls + 1 floor slab
      expect(full.materialCount).toBeGreaterThanOrEqual(2);
      expect(full.triangleCount).toBeGreaterThan(0);
      expect(full.vertexCount).toBeGreaterThan(0);
      expect(full.truncated).toBe(false);
      expect(typeof full.glbBase64).toBe("string");

      const decoded = Buffer.from(full.glbBase64, "base64");
      expect(decoded.byteLength).toBe(full.bytes);
      // Verify GLB binary header: magic = "glTF" (0x46546c67), version = 2, length = bytes.
      expect(decoded.subarray(0, 4).toString("ascii")).toBe("glTF");
      expect(decoded.readUInt32LE(0)).toBe(0x46546c67);
      expect(decoded.readUInt32LE(4)).toBe(2);
      expect(decoded.readUInt32LE(8)).toBe(full.bytes);

      const capped = reports.get("capped") as GlbExportSummary;
      expect(capped.bytes).toBe(full.bytes);
      expect(capped.truncated).toBe(true);
      expect(capped.glbBase64.length).toBe(64);
      expect(Buffer.from(capped.glbBase64.slice(0, 8), "base64").subarray(0, 4).toString("ascii")).toBe("glTF");

      const noB64 = reports.get("noB64") as GlbExportSummaryWithoutBase64;
      expect(noB64.bytes).toBe(full.bytes);
      expect(noB64.nodeCount).toBe(full.nodeCount);
      expect(noB64.materialCount).toBe(full.materialCount);
      expect(noB64.truncated).toBe(false);
      expect("glbBase64" in noB64).toBe(false);
    });
  });

  describe("layerSets and setLayerSet", () => {
    it("lists registered kernel.material_layer_set assemblies and assigns material.layer_set driving face resolution", async () => {
      const script = defineScript({
        kind: "layout",
        reads: { levels: true, kinds: ["wall"] },
        parameters: {},
        run(ctx) {
          const all = rendering.layerSets(ctx);
          const cedar = rendering.layerSets(ctx, { query: "cedar" });
          ctx.report("counts", { all: all.length, cedar: cedar.length, firstId: cedar[0]?.id, r: cedar[0]?.rImperial });

          const lv = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.m(0) });
          const wallId = building.wall(ctx, {
            id: "w-ls-1",
            level: lv,
            from: { x: units.m(0), y: units.m(0) },
            to: { x: units.m(6), y: units.m(0) },
            height: units.m(3),
            thickness: units.mm(254),
          });
          rendering.setLayerSet(ctx, wallId, "architecture.ext_wall_cedar_rainscreen");
          ctx.report("wallId", wallId);
        },
      });

      const base = emptyModel("layer-sets-assign");
      const out = await runScript(script, {
        slice: sliceModel(base, script.manifest.reads, [], [...FEATURES]),
        values: {},
        scriptHash: "sha256:rendering-layer-sets",
      });
      const counts = (out.report ?? []).find((r) => r.label === "counts")?.value as {
        all: number;
        cedar: number;
        firstId: string;
        r: number;
      };
      const wallId = (out.report ?? []).find((r) => r.label === "wallId")?.value as string;
      expect(counts.all).toBeGreaterThanOrEqual(8);
      expect(counts.cedar).toBeGreaterThanOrEqual(1);
      expect(counts.firstId).toBe("architecture.ext_wall_cedar_rainscreen");
      expect(counts.r).toBeGreaterThan(10);

      const model = applyOutput(base, out);
      const wall = model.elements[wallId] as Wall;
      expect(wall).toBeDefined();
      expect(wall.values?.["material.layer_set"]).toBe("architecture.ext_wall_cedar_rainscreen");
      const faces = resolveElementFaceMaterials(model, wall);
      expect(faces.exterior?.id).toBe("architecture.cedar_siding");
      expect(faces.interior?.id).toBe("architecture.plaster_warm");
    });
  });

  describe("layer set round trip and many ids", () => {
    it("feeds every built-in layer set's layers straight back into defineLayerSet", async () => {
      const builtIns = materialLayerSetCatalogue();
      expect(builtIns.size).toBeGreaterThanOrEqual(8);
      const script = defineScript({
        kind: "layout",
        reads: { levels: true },
        parameters: {},
        run(ctx) {
          const sets = rendering.layerSets(ctx);
          for (const [i, set] of sets.entries()) {
            rendering.defineLayerSet(ctx, {
              id: `project.copy_${i}`,
              name: `Copy of ${set.name}`,
              layers: set.layers.map((l) => ({ material: l.materialId, thickness: units.mm(l.thicknessMm), ...(l.function !== undefined ? { function: l.function } : {}) })),
            });
          }
          ctx.report("copied", sets.map((s) => s.id));
        },
      });
      const base = emptyModel("layer-set-round-trip");
      const out = await runScript(script, { slice: sliceModel(base, script.manifest.reads, [], [...FEATURES]), values: {}, scriptHash: "sha256:layer-set-round-trip" });
      const copied = out.report?.find((r) => r.label === "copied")?.value as string[];
      expect(copied).toEqual(expect.arrayContaining([...builtIns.keys()]));
      expect(materialLayerSetRowProblems([...builtIns.values()])).toEqual([]);
      const model = applyOutput(base, out);
      const stucco = copied.indexOf("architecture.ext_wall_stucco_r20");
      expect(layerSetIn(model.elements, `project.copy_${stucco}`)?.layers.map((l) => l.function)).toEqual(["finish", "insulation", "structure", "finish"]);
    });

    it("refuses a layer function outside the vocabulary, for a project set and an add-on row alike", async () => {
      const script = defineScript({
        kind: "layout", reads: {}, parameters: {},
        run(ctx) {
          rendering.defineLayerSet(ctx, { id: "project.bad", name: "Bad", layers: [{ material: "architecture.batt_insulation", thickness: units.mm(90), function: "thermal" }] });
        },
      });
      await expect(runScript(script, { slice: sliceModel(emptyModel(), script.manifest.reads, [], [...FEATURES]), values: {}, scriptHash: "sha256:bad-layer-fn" })).rejects.toThrow(/function is one of structure, substrate, insulation/);
      expect(materialLayerSetRowProblems([{ id: "zz.wall", layers: [{ materialId: "zz.batt", thicknessMm: 90, function: "thermal" }] }])).toEqual([
        expect.stringContaining('layer 1 function "thermal" is not one of structure'),
      ]);
      expect(materialLayerSetRowProblems([{ id: "zz.wall", layers: [{ materialId: "zz.board", thicknessMm: 16, function: "fp.rated_board" }] }])).toEqual([]);
    });

    it.each(["keynote", "setMaterial"])("rejects the entire script if %s has no targets after a valid edit", async (helper) => {
      const script = defineScript({
        kind: "layout", reads: { levels: true }, parameters: {},
        run(ctx) {
          building.level(ctx, { id: "L1", name: "Level 1", elevation: units.m(0) });
          if (helper === "keynote") documents.keynote(ctx, [], "W1");
          else building.setMaterial(ctx, [], "architecture.stucco_white");
        },
      });
      const base = emptyModel("empty-targets");
      await expect(runScript(script, { slice: sliceModel(base, script.manifest.reads, [], [...FEATURES]), values: {}, scriptHash: "sha256:empty-targets" }))
        .rejects.toThrow(/Step 2 .*set_element_values.*elementIds/);
      expect(base.elements).toEqual({});
    });

    it("splits 1,200 ids into set_element_values of at most 500 for every material and layer set helper", async () => {
      const N = 1200;
      const script = defineScript({
        kind: "layout",
        reads: { levels: true, kinds: ["wall"] },
        parameters: {},
        run(ctx) {
          const lv = building.level(ctx, { id: "L1", name: "Level 1", elevation: units.m(0) });
          const ids: string[] = [];
          for (let i = 0; i < N; i++) {
            ids.push(building.wall(ctx, { id: `w-many-${i}`, level: lv, from: { x: units.m(i * 2), y: units.m(0) }, to: { x: units.m(i * 2 + 1), y: units.m(0) }, height: units.m(3), thickness: units.mm(254) }));
          }
          rendering.setLayerSet(ctx, ids, "architecture.ext_wall_stucco_r20");
          rendering.setMaterial(ctx, ids, "architecture.stucco_white");
          rendering.setFaceMaterials(ctx, ids, { interior: "architecture.plaster_warm" });
          rendering.setMaterialUv(ctx, ids, { scaleU: 2 });
          rendering.setMaterialPlanarReflection(ctx, ids, { enabled: false });
          building.setMaterial(ctx, ids, "architecture.stucco_white");
          documents.keynote(ctx, ids, "W1");
          ctx.report("ids", { count: ids.length, sample: [ids[0], ids[499], ids[500], ids[N - 1]] });
        },
      });
      const base = emptyModel("many-ids");
      const out = await runScript(script, { slice: sliceModel(base, script.manifest.reads, [], [...FEATURES]), values: {}, scriptHash: "sha256:many-ids" });
      if (out.kind !== "edits") throw new Error(out.kind);
      const sets = out.batches.flatMap((b) => b.commands).filter((c): c is Extract<typeof c, { type: "set_element_values" }> => c.type === "set_element_values");
      // Seven helpers, each split 500 + 500 + 200.
      expect(sets.map((c) => c.elementIds.length)).toEqual(Array.from({ length: 7 }, () => [500, 500, 200]).flat());
      const { count, sample } = out.report?.find((r) => r.label === "ids")?.value as { count: number; sample: string[] };
      expect(count).toBe(N);
      const model = applyOutput(base, out);
      const ids = Object.values(model.elements).filter((e) => e.kind === "wall").map((e) => e.id as string);
      expect(ids).toHaveLength(N);
      for (const id of sample) {
        const wall = model.elements[id] as Wall;
        expect(wall.values).toMatchObject({ "material.layer_set": "architecture.ext_wall_stucco_r20", [MATERIAL_ID_KEY]: "architecture.stucco_white", [MATERIAL_INTERIOR_ID_KEY]: "architecture.plaster_warm" });
      }
      const clear = defineScript({
        kind: "layout", reads: { kinds: ["wall"] }, parameters: {},
        run(ctx) { rendering.setLayerSet(ctx, ids, null); },
      });
      const cleared = await runScript(clear, { slice: sliceModel(model, clear.manifest.reads, [], [...FEATURES]), values: {}, scriptHash: "sha256:many-ids-clear" });
      if (cleared.kind !== "edits") throw new Error(cleared.kind);
      expect(cleared.batches.flatMap((b) => b.commands).map((c) => (c as { elementIds: string[] }).elementIds.length)).toEqual([500, 500, 200]);
      const after = applyOutput(model, cleared);
      for (const id of sample) expect((after.elements[id] as Wall).values?.["material.layer_set"]).toBeUndefined();
    });
  });

  describe("Phase 3: visual asset library, solar ephemeris, and site visual context", () => {
    it("browses curated cross-trade visual assets, attaches by id, computes solar position, and authors site context", async () => {
      const script = defineScript({
        kind: "layout",
        reads: {},
        parameters: {},
        run(ctx) {
          const all = rendering.visualAssets(ctx);
          const electrical = rendering.visualAssets(ctx, { domain: "electrical" });
          const ladder = rendering.visualAsset(ctx, "electrical.cable_tray_ladder");
          if (!ladder) throw new Error("missing electrical.cable_tray_ladder");

          const b = parts.part("Switchgear", { type: "Main 480V", category: "electrical_equipment" });
          b.box({ length: units.mm(1800), width: units.mm(960), height: units.mm(2280) });
          ctx.edit({ type: "save_part_types", types: [{ typeId: "test:switchgear@1", definition: b.build() }] });
          rendering.attachLibraryAsset(ctx, "test:switchgear@1", "electrical.switchgear_cabinet");

          const sun = rendering.solarPosition(ctx, { localTimeHours: 14.5, month: 6, day: 21 });
          const siteCtx = rendering.setSiteContext(ctx, {
            surroundingMassing: [
              {
                id: "neighbor-1",
                label: "West Neighbor",
                footprint: [
                  { x: units.m(-30), y: units.m(-10) },
                  { x: units.m(-15), y: units.m(-10) },
                  { x: units.m(-15), y: units.m(10) },
                  { x: units.m(-30), y: units.m(10) },
                ],
                height: units.m(12),
              },
            ],
            scatterGroups: [
              {
                id: "trees",
                assetId: "civil.deciduous_tree",
                instances: [
                  { x: units.m(-5), y: units.m(-6), scale: 1.1 },
                  { x: units.m(10), y: units.m(-6), scale: 0.95 },
                ],
              },
            ],
          });

          ctx.report("phase3", {
            totalAssets: all.length,
            electricalCount: electrical.length,
            ladderUriKind: ladder.uriKind,
            sunAlt: sun.altitudeDeg,
            massingCount: siteCtx.surroundingMassing?.length ?? 0,
            scatterCount: siteCtx.scatterGroups?.length ?? 0,
          });
        },
      });

      const base = emptyModel("phase3-rendering");
      const out = await runScript(script, {
        slice: sliceModel(base, script.manifest.reads, [], [...FEATURES]),
        values: {},
        scriptHash: "sha256:rendering-phase3",
      });
      const r = (out.report ?? []).find((x) => x.label === "phase3")?.value as {
        totalAssets: number;
        electricalCount: number;
        ladderUriKind: string;
        sunAlt: number;
        massingCount: number;
        scatterCount: number;
      };
      expect(r.totalAssets).toBeGreaterThanOrEqual(17);
      expect(r.electricalCount).toBeGreaterThanOrEqual(5);
      expect(r.ladderUriKind).toBe("data");
      expect(r.sunAlt).toBeGreaterThan(40);
      expect(r.massingCount).toBe(1);
      expect(r.scatterCount).toBe(1);

      const applied = applyOutput(base, out);
      const swg = applied.elements["test:switchgear@1"];
      expect(swg?.kind).toBe("part_type");
      if (swg?.kind === "part_type") {
        expect(swg.definition.visualAsset?.uri.startsWith("data:model/gltf-binary;base64,")).toBe(true);
      }
      const site = applied.elements["site"];
      expect(site?.kind).toBe("site");
      if (site?.kind === "site") {
        expect(site.visualContext?.surroundingMassing).toHaveLength(1);
        expect(site.visualContext?.scatterGroups?.[0]?.instances).toHaveLength(2);
      }
    });

    it("persists lightingPreset, solar time, and exposureOffset on realisticView & setViewAtmosphere (#902)", async () => {
      const script = defineScript({
        kind: "layout",
        reads: {},
        parameters: {},
        run(ctx) {
          const viewId = rendering.realisticView(ctx, {
            id: "view-dusk-test",
            name: "3D — Dusk Still",
            eye: [units.m(24), units.m(-14), units.m(7)],
            target: [units.m(10), units.m(6), units.m(2.5)],
            lightingPreset: "dusk",
            localTimeHours: 19.5,
            dayOfYear: 172,
            exposureOffset: 0.25,
          });
          rendering.setViewAtmosphere(ctx, viewId, {
            lightingPreset: "night",
            useSolarTime: false,
            exposureOffset: -0.15,
            emitterDimmer: 1.5,
            emitterColorTempK: 2700,
          });
          ctx.report("view", { viewId });
        },
      });

      const base = emptyModel("view-atmosphere-test");
      const out = await runScript(script, {
        slice: sliceModel(base, script.manifest.reads, [], [...FEATURES]),
        values: {},
        scriptHash: "sha256:view-atmosphere",
      });
      const applied = applyOutput(base, out);
      const view = applied.elements["view-dusk-test"];
      expect(view?.kind).toBe("view");
      if (view?.kind === "view") {
        expect(view.props?.atmosphere).toEqual({
          lightingPreset: "night",
          useSolarTime: false,
          exposureOffset: -0.15,
          emitterDimmer: 1.5,
          emitterColorTempK: 2700,
        });
      }
    });

    it("builds validated 4K/EXR still specs and Catmull-Rom camera paths", async () => {
      const script = defineScript({
        kind: "layout",
        reads: {},
        parameters: {},
        run(ctx) {
          const still = rendering.stillSpec(ctx, {
            preset: "uhd_4k",
            format: "exr",
            samples: 64,
            backendId: "viewer.pathtracer",
            filename: "campus-4k.exr",
          });
          const path = rendering.cameraPath(ctx, {
            name: "Golden Hour Tour",
            fps: 30,
            keyframes: [
              {
                timeSec: 0,
                eye: [units.m(24), units.m(-14), units.m(7)],
                target: [units.m(10), units.m(6), units.m(2.5)],
                atmosphere: { localTimeHours: 14, useSolarTime: true },
              },
              {
                timeSec: 6,
                eye: [units.m(18), units.m(-18), units.m(5)],
                target: [units.m(10), units.m(6), units.m(2.5)],
                atmosphere: { localTimeHours: 17.5, useSolarTime: true },
              },
            ],
          });
          ctx.report("w2", { still, path });
        },
      });

      const base = emptyModel("w2-still-path");
      const out = await runScript(script, {
        slice: sliceModel(base, script.manifest.reads, [], [...FEATURES]),
        values: {},
        scriptHash: "sha256:w2-still-path",
      });
      const r = (out.report ?? []).find((x) => x.label === "w2")?.value as {
        still: { width: number; height: number; format: string; samples: number; backendId: string };
        path: { name: string; fps: number; keyframes: { timeSec: number; eyeMm: { x: number } }[] };
      };
      expect(r.still.width).toBe(3840);
      expect(r.still.height).toBe(2160);
      expect(r.still.format).toBe("exr");
      expect(r.still.samples).toBe(64);
      expect(r.still.backendId).toBe("viewer.pathtracer");
      expect(r.path.name).toBe("Golden Hour Tour");
      expect(r.path.keyframes).toHaveLength(2);
      expect(r.path.keyframes[0]!.eyeMm.x).toBe(24000);
    });

    it("persists and clears per-element UV transforms via rendering.setMaterialUv", async () => {
      const base = emptyModel("w3-uv");
      const setScript = defineScript({
        kind: "layout",
        reads: {},
        parameters: {},
        run(ctx) {
          const level = building.level(ctx, { name: "L1", elevation: units.m(0) });
          const wallId = building.wall(ctx, {
            level,
            from: { x: units.m(0), y: units.m(0) },
            to: { x: units.m(6), y: units.m(0) },
            height: units.m(3),
            thickness: units.mm(200),
          });
          rendering.setMaterialUv(ctx, wallId, { scaleU: 2, scaleV: 1.5, offsetU: 0.25, offsetV: -0.1, rotationDeg: 90 });
          ctx.report("wallId", wallId);
        },
      });
      const out = await runScript(setScript, {
        slice: sliceModel(base, setScript.manifest.reads, [], [...FEATURES]),
        values: {},
        scriptHash: "sha256:w3-uv",
      });
      const updated = applyOutput(base, out);
      const wallId = (out.report ?? []).find((x) => x.label === "wallId")?.value as string;
      const wall = updated.elements[wallId] as Wall | undefined;
      expect(wall).toBeDefined();
      const uv = resolveElementMaterialUvTransform(updated, wall!);
      expect(uv).toEqual({ scaleU: 2, scaleV: 1.5, offsetU: 0.25, offsetV: -0.1, rotationDeg: 90 });
    });

    it("checks conflicting source part counts even when replacing all existing buildings", async () => {
      const origin = { latitudeDeg: 37.5407, longitudeDeg: -77.436 };
      const ring = [[-77.436, 37.541], [-77.435, 37.541], [-77.435, 37.542], [-77.436, 37.541]];
      const other = ring.map(([x, y]) => [x! + 0.002, y]);
      const script = defineScript({
        kind: "layout",
        reads: { kinds: ["site"] },
        parameters: {},
        run(ctx) {
          rendering.importSiteBuildingsGeoJson(ctx, {
            type: "FeatureCollection",
            features: [
              { type: "Feature", id: "campus", geometry: { type: "Polygon", coordinates: [ring] } },
              { type: "Feature", id: "campus", geometry: { type: "MultiPolygon", coordinates: [[ring], [other]] } },
            ],
          }, { origin, replace: true });
        },
      });
      await expect(runScript(script, {
        slice: sliceModel(emptyModel(), script.manifest.reads, [], [...FEATURES, ...Object.values(PROTOCOL_FEATURES)]),
        values: {},
        scriptHash: "sha256:site-conflicting-parts",
      })).rejects.toThrow(/conflicting part counts/);
    });

    it("ingests GeoJSON footprints, DEM grids, and georeferenced imagery via rendering site-context helpers", async () => {
      const origin = { latitudeDeg: 37.5407, longitudeDeg: -77.436, elevationMm: 45_000, trueNorthDeg: 15 };
      const bundle = generateSyntheticSiteContextBundle(origin, 100);
      const base = emptyModel("w4-site-context");
      const script = defineScript({
        kind: "layout",
        reads: {},
        parameters: {},
        run(ctx) {
          const bldgs = rendering.importSiteBuildingsGeoJson(ctx, bundle.buildingsGeoJson, { origin });
          // Reimport the nearest footprint without moving it behind the others.
          // Staging a redundant edit here would abort the subsequent imports.
          const repeated = rendering.importSiteBuildingsGeoJson(ctx, bundle.buildingsGeoJson, { origin, maxFootprints: 1 });
          ctx.report("repeated", repeated);
          const drape = rendering.setSiteImageryGeoBounds(ctx, {
            uri: bundle.imagery!.uri,
            boundsWgs84: bundle.imagery!.boundsWgs84,
            opacity: 0.85,
            origin,
          });
          const dem = rendering.importSiteDemGrid(ctx, bundle.demGrid!, { origin, maxGridDim: 8 });
          ctx.report("imported", { bldgs, drape, dem });
        },
      });
      const out = await runScript(script, {
        slice: sliceModel(base, script.manifest.reads, [], [...FEATURES, ...Object.values(PROTOCOL_FEATURES)]),
        values: {},
        scriptHash: "sha256:w4-site",
      });
      const updated = applyOutput(base, out);
      const site = siteOf(updated);
      expect(site.visualContext?.surroundingMassing?.length).toBeGreaterThanOrEqual(4);
      expect(site.visualContext?.imageryDrape?.uri).toBe(bundle.imagery!.uri);
      const summary = (out.report ?? []).find((x) => x.label === "imported")?.value as {
        bldgs: { count: number };
        dem: { surfaceId: string; pointCount: number };
      };
      expect(summary.bldgs.count).toBeGreaterThanOrEqual(4);
      expect(site.visualContext?.surroundingMassing?.[0]?.id).toMatch(/^ctx-mass:manual:v1:/);
      expect(out.report?.find((x) => x.label === "repeated")?.value).toEqual({
        count: 1, ids: [site.visualContext?.surroundingMassing?.[0]?.id],
      });
      if (out.kind !== "edits") throw new Error("Expected site edits");
      const commands = out.batches.flatMap((batch) => batch.commands);
      expect(commands.map((cmd) => cmd.type)).toEqual([
        "set_site_visual_context", "set_site_visual_context", "civil.build_grading_surface",
      ]);
      expect(commands[2]).toMatchObject({ featureLineIds: [] });
      expect(summary.dem.surfaceId).toBe("dem-existing-ground");
      expect(summary.dem.pointCount).toBe(64);
    });

    it("anchors a State Plane aerial with its credit and switches it on under a site plan", async () => {
      const base = emptyModel("site-aerial-projected");
      const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
      const script = defineScript({
        kind: "layout",
        reads: { levels: true },
        parameters: {},
        run(ctx) {
          const level = building.level(ctx, { name: "Level 1", elevation: units.m(0) });
          rendering.setSiteImageryGeoBounds(ctx, {
            uri: png,
            boundsProjected: { minEasting: 931_100, minNorthing: 730_000, maxEasting: 933_710, maxNorthing: 732_160, unit: "ftUS" },
            projectedOrigin: { easting: 932_300, northing: 731_050 },
            attribution: "USDA NAIP Nov 2019 via USGS US Topo, public domain",
            provider: "usgs.naip",
            capturedOn: "2019-11",
            license: "public-domain",
          });
          const plan = documents.planView(ctx, { level, name: "Site Aerial", scale: 1200 });
          documents.setView(ctx, plan, { siteImagery: { opacityPct: 60, halftone: true } });
          ctx.report("settings", documents.viewSettings(ctx, plan).siteImagery);
        },
      });
      const out = await runScript(script, {
        slice: sliceModel(base, script.manifest.reads, [], [...FEATURES, ...Object.values(PROTOCOL_FEATURES)]),
        values: {},
        scriptHash: "sha256:site-aerial-projected",
      });
      const drape = siteOf(applyOutput(base, out)).visualContext?.imageryDrape;
      const usFt = 1_200_000 / 3937;
      expect(drape?.boundsMm.minX).toBeCloseTo(-1200 * usFt, 0);
      expect(drape?.boundsMm.maxY).toBeCloseTo(1110 * usFt, 0);
      expect(drape).toMatchObject({ provider: "usgs.naip", capturedOn: "2019-11", license: "public-domain" });
      expect(out.report?.find((x) => x.label === "settings")?.value).toEqual({ opacityPct: 60, halftone: true });
    });

    it("refuses a non-https picture and points at licensed or public-domain sources", async () => {
      const script = defineScript({
        kind: "layout",
        reads: {},
        parameters: {},
        run(ctx) {
          rendering.setSiteImageryGeoBounds(ctx, {
            uri: "http://mt1.google.com/vt/lyrs=s&x=1&y=2&z=3",
            boundsWgs84: { south: 37.539, west: -77.438, north: 37.542, east: -77.434 },
            origin: { latitudeDeg: 37.5407, longitudeDeg: -77.436 },
          });
        },
      });
      await expect(runScript(script, {
        slice: sliceModel(emptyModel(), script.manifest.reads, [], [...FEATURES, ...Object.values(PROTOCOL_FEATURES)]),
        values: {},
        scriptHash: "sha256:site-aerial-refuse",
      })).rejects.toThrow(/Map Tiles API|NAIP/);
    });

    it("places/removes surface decals and toggles per-element planar reflections via rendering helpers", async () => {
      const base = emptyModel("w5-decals-reflections");
      const script = defineScript({
        kind: "layout",
        reads: { levels: true, kinds: ["wall"] },
        parameters: {},
        run(ctx) {
          building.level(ctx, { name: "L1", elevation: units.m(0) });
          const wallId = building.wall(ctx, {
            level: "L1",
            from: { x: units.m(0), y: units.m(0) },
            to: { x: units.m(4), y: units.m(0) },
            height: units.m(3),
            thickness: units.mm(200),
          });
          rendering.setMaterialPlanarReflection(ctx, wallId, { enabled: true, opacity: 0.85 });
          rendering.addSurfaceDecal(ctx, {
            id: "lobby-sign",
            label: "Lobby Signage",
            kind: "signage",
            imageUri: "preset:signage",
            position: [units.m(2), units.m(0.1), units.m(2)],
            normal: [0, -1, 0],
            width: units.m(1.6),
            height: units.m(0.5),
          });
          rendering.addSurfaceDecal(ctx, {
            id: "temp-marking",
            label: "Temporary",
            kind: "marking",
            imageUri: "preset:wayfinding",
            position: [units.m(1), units.m(1), units.m(0)],
            normal: [0, 0, 1],
            width: units.m(1),
            height: units.m(1),
          });
          const removed = rendering.removeSurfaceDecal(ctx, "temp-marking");
          ctx.report("result", { wallId, removed });
        },
      });
      const out = await runScript(script, {
        slice: sliceModel(base, script.manifest.reads, [], [...FEATURES]),
        values: {},
        scriptHash: "sha256:w5-decals",
      });
      const updated = applyOutput(base, out);
      const summary = (out.report ?? []).find((x) => x.label === "result")?.value as {
        wallId: string;
        removed: boolean;
      };
      expect(summary.removed).toBe(true);
      const wall = updated.elements[summary.wallId];
      expect(wall).toBeDefined();
      expect(resolveElementPlanarReflection(updated, wall!)).toEqual({ enabled: true, opacity: 0.85 });
      const decals = siteOf(updated).visualContext?.decals ?? [];
      expect(decals).toHaveLength(1);
      expect(decals[0]?.id).toBe("lobby-sign");
      expect(decals[0]?.widthMm).toBe(1600);
      expect(decals[0]?.normal).toEqual({ x: 0, y: -1, z: 0 });
    });
  });
});
