/**
 * @jest-environment node
 *
 * Sheet A-1102: the Civil landscape library on an amenity deck at dusk.
 * Every plant, amenity, figure and light is a built-in Civil type pinned into
 * the model at its real size; the groundcover is a planted site surface; the
 * lights' materials glow; the pool light sits on the pool face of its wall.
 */
import { allMaterials, boxAabb, buildViewScene, elementsAabb, executeCommand, materialOf, partToWorld, resolveGeometry, resolveSymbol, storedViewportOverhangs, type ModelState, type PartInstance } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { activeLintRules, DEFAULT_LINT_CONFIG, LintEngine } from "@permitzip/bim-lint";
import { CIVIL_EMISSIVE_MATERIAL_IDS, CIVIL_MATERIAL, LANDSCAPE_PART_TYPE_ID } from "@permitzip/bim-pack-civil";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import {
  LANDSCAPE_3D,
  LANDSCAPE_GROUNDCOVER,
  LANDSCAPE_GROUP,
  LANDSCAPE_PLACEMENTS,
  LANDSCAPE_PLAN,
  LANDSCAPE_POOL_LIGHT,
  LANDSCAPE_SHEET,
} from "../src/seed/showcase-landscape";

const FT = 304.8;

describe("Showcase A-1102: landscape library", () => {
  const model = createShowcaseDemoModel();
  const inPacks = <T,>(fn: () => T): T => withModelStatePacks(model, fn);
  const part = (id: string) => {
    const el = model.elements[id];
    if (el?.kind !== "part") throw new Error(`${id} is not a part`);
    return el as PartInstance;
  };

  it("places every landscape type once, pinned into the model, with the values the sheet gives", () => {
    const placed = [...LANDSCAPE_PLACEMENTS.map((p) => p.id), LANDSCAPE_POOL_LIGHT].map(part);
    // All seventeen types of the library are on the sheet.
    expect(new Set(placed.map((p) => p.typeId))).toEqual(new Set(Object.values(LANDSCAPE_PART_TYPE_ID)));
    for (const id of Object.values(LANDSCAPE_PART_TYPE_ID)) expect(model.elements[id]).toMatchObject({ kind: "part_type" });
    expect(part("a1102-royal-palm").values).toMatchObject({ trunk_height: Math.round(22 * FT) });
    expect(part("a1102-umbrella-closed").values).toMatchObject({ open: false });
    // The royal palm's trunk is drawn to the height given.
    const palmType = model.elements[LANDSCAPE_PART_TYPE_ID.royalPalm];
    if (palmType?.kind !== "part_type") throw new Error("royal palm type not pinned");
    const trunkTop = Math.max(...resolveGeometry(palmType.definition, part("a1102-royal-palm").values ?? {})
      .filter((g) => g.kind === "cylinder" && g.material === CIVIL_MATERIAL.palmTrunkSmooth)
      .map((g) => (g.kind === "cylinder" ? g.center[2] + g.height / 2 : 0)));
    expect(trunkTop).toBeCloseTo(Math.round(22 * FT), 0);
    expect(model.elements[LANDSCAPE_GROUP]).toMatchObject({ entry: { defaultVisibility: "hide" } });
  });

  it("fills the planted bed with groundcover as a site surface whose top is grade", () => {
    expect(model.elements[LANDSCAPE_GROUNDCOVER]).toMatchObject({
      kind: "slab", classId: "civil.site_surface", thickness: 152,
      placement: { offsetMm: 0, vertical: "top" }, values: { "material.id": CIVIL_MATERIAL.groundcover },
    });
  });

  it("mounts the pool light on the pool face of the basin wall, below the water line", () => {
    const light = part(LANDSCAPE_POOL_LIGHT);
    const wall = model.elements["a1102-pool-wall-n"];
    if (wall?.kind !== "wall") throw new Error("pool wall missing");
    expect(light.host).toMatchObject({ kind: "wall_face", elementId: wall.id, side: 1 });
    // The wall runs along the pool's north edge; the pool face is to its south.
    expect(light.position.y).toBeLessThan(wall.start.y);
    expect(light.offsetMm).toBeLessThan(-152);
  });

  it("lights it with emissive materials the realistic view reads", () => {
    inPacks(() => {
      const emissive = allMaterials().filter((m) => m.emissive !== undefined).map((m) => m.id);
      expect(emissive).toEqual(expect.arrayContaining([...CIVIL_EMISSIVE_MATERIAL_IDS]));
      for (const id of CIVIL_EMISSIVE_MATERIAL_IDS) expect(materialOf(id)?.emissiveIntensity).toBeGreaterThan(1);
    });
    const view = model.elements[LANDSCAPE_3D];
    expect(view).toMatchObject({ kind: "view", props: { visualStyle: "realistic", atmosphere: { lightingPreset: "dusk" } } });
  });

  it("keeps the entire crown of each palm inside both view crops", () => {
    const plan = model.elements[LANDSCAPE_PLAN];
    const view = model.elements[LANDSCAPE_3D];
    if (plan?.kind !== "view" || view?.kind !== "view" || !view.props?.cropBox3d) throw new Error("Missing landscape crops");
    const box = boxAabb(view.props.cropBox3d);
    for (const id of ["a1102-royal-palm", "a1102-sabal-palm", "a1102-foxtail-palm", "a1102-date-palm"]) {
      const tree = part(id);
      const type = model.elements[tree.typeId];
      if (type?.kind !== "part_type") throw new Error(`Missing palm type for ${id}`);
      const crown = resolveSymbol(type.definition, tree.values ?? {}).find(s => s.kind === "polyline");
      if (crown?.kind !== "polyline") throw new Error(`Missing crown symbol for ${id}`);
      for (const point of crown.points) {
        const world = partToWorld(tree, point);
        for (const axis of ["x", "y"] as const) {
          expect(world[axis]).toBeGreaterThan(plan.cropMin[axis]);
          expect(world[axis]).toBeLessThan(plan.cropMax[axis]);
        }
      }
      const bounds = elementsAabb(model, [id]);
      if (!bounds) throw new Error(`Missing bounds for ${id}`);
      for (const axis of ["x", "y", "z"] as const) {
        expect(bounds.min[axis]).toBeGreaterThan(box.min[axis]);
        expect(bounds.max[axis]).toBeLessThan(box.max[axis]);
      }
    }
  });

  it("draws each part's plan symbol in the plan", () => {
    const scene = (m: ModelState) => withModelStatePacks(m, () => buildViewScene(m, LANDSCAPE_PLAN).scene.primitives);
    const partIds = [...LANDSCAPE_PLACEMENTS.map((p) => p.id), LANDSCAPE_POOL_LIGHT];
    const r = executeCommand(model, { type: "delete_elements", ids: partIds });
    if (!r.ok) throw new Error(r.error.message);
    const circles = (m: ModelState) => scene(m).filter((p) => p.kind === "circle").length;
    // Palm crowns, shrubs, the umbrella canopy, the fire pit and the lights are circles in plan.
    expect(circles(model) - circles(r.model)).toBeGreaterThanOrEqual(15);
    expect(scene(model).length - scene(r.model).length).toBeGreaterThan(60);
  });

  it("lays the deck out with nothing passing through anything else", () => {
    const ids = new Set([...LANDSCAPE_PLACEMENTS.map((p) => p.id), LANDSCAPE_POOL_LIGHT]);
    const findings = inPacks(() => {
      const eng = new LintEngine(activeLintRules());
      eng.build(model, []);
      return eng.check({ config: { ...DEFAULT_LINT_CONFIG, ruleset: "coordination" } });
    });
    const ours = findings.filter((f) => (f.rule === "clash-hard" || f.rule === "clash-self") && f.elementIds.some((id) => ids.has(id)));
    expect(ours.map((f) => f.message)).toEqual([]);
  });

  it("puts the plan and the dusk view on A-1102 inside the sheet", () => {
    expect(model.elements[LANDSCAPE_SHEET]).toMatchObject({ kind: "sheet", number: "A-1102", title: "LANDSCAPE LIBRARY" });
    expect(storedViewportOverhangs(model, ["vp-a1102-plan", "vp-a1102-3d"])).toEqual([]);
  });
});
