/** @jest-environment node */
import { MeshCache } from "@permitzip/bim-geometry";
import {
  DEFAULT_SETTINGS, MATERIAL_POINT, asElementId, asRevision, exampleRooftopUnit, setPartMeshProvider,
  type ModelState, type PartInstance, type PartTypeElement,
} from "@permitzip/bim-kernel";
import { exportGlb } from "@permitzip/bim-kernel/formats";
import { bindModelPacks, contribute, definePack, PackSet, unbindModelPacks } from "@permitzip/bim-kernel/packs";
import { nodeManifoldEngine } from "../../bim-geometry/testing/node-manifold";
import { elementSolids } from "../src/native-geometry";

it("keeps a glowing cabinet finish off an unpainted curb before and after the engine loads", async () => {
  const pack = definePack({ id: "fixture", name: "Fixture", version: "1.0.0", kernel: "^1.11.0" }, [
    contribute(MATERIAL_POINT, [
      { id: "fixture.lens", name: "Lens", color: "#fff9ed", emissive: "#ff0000" },
      { id: "fixture.case", name: "Case", color: "#555555" },
    ]),
  ]);
  const base = exampleRooftopUnit();
  if (!base.model) throw new Error("expected example model");
  const design = structuredClone(base.model);
  const body = design.features.find(f => f.id === "body");
  if (!body || !("material" in body)) throw new Error("expected cabinet finish");
  body.material = "fixture.lens";
  const type: PartTypeElement = {
    id: asElementId("t"), kind: "part_type", version: 0, authoredRev: {},
    definition: { ...base, model: design, typeValues: { ...base.typeValues, material_id: "fixture.case" } },
  };
  const part: PartInstance = {
    id: asElementId("p"), kind: "part", version: 0, authoredRev: {}, typeId: type.id, levelId: asElementId("L1"),
    position: { x: 0, y: 0 }, offsetMm: 0, rotationDeg: 0, mark: "FX-1", values: {},
  };
  const model: ModelState = { modelId: "finish-check", revision: asRevision(0), settings: DEFAULT_SETTINGS, connections: [], elements: { p: part, t: type } };
  bindModelPacks(model.modelId, PackSet.create([pack]));
  try {
    for (const provider of [null, new MeshCache(await nodeManifoldEngine())]) {
      setPartMeshProvider(provider);
      expect(elementSolids(part, undefined, model).map(s => s.materialId).sort()).toEqual(["fixture.case", "fixture.lens"]);
      const { scene } = exportGlb(model, { kind: "elements", ids: [part.id] });
      expect(scene.materials.map(m => m.name).sort()).toEqual(["Case", "Lens"]);
      expect(scene.materials.filter(m => m.emissiveFactor).map(m => m.name)).toEqual(["Lens"]);
    }
  } finally {
    setPartMeshProvider(null);
    unbindModelPacks(model.modelId);
  }
});
