/**
 * @jest-environment node
 *
 * Sheet A-1095: water as a material. A pool (a recessed tiled floor with a
 * slab of pool water at its water line) and a pond (a gravel bottom under a
 * slab of pond water, banked by a lawn). The water materials carry the water
 * pattern and IOR, and every plan draws the water symbol on a slab whose top
 * is water; the same slab with a concrete top draws none.
 */
import {
  activeClassRegistry,
  allMaterials,
  buildClassIndex,
  buildViewScene,
  executeCommand,
  materialOf,
  materialRowProblems,
  priceTakeoff,
  quantityDeltasBetween,
  resolveElementFaceMaterials,
  storedViewportOverhangs,
  type CostSourceDef,
  type ModelState,
  withUpgradePolicy,
  type Primitive,
} from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { CIVIL_CLASS, CIVIL_MATERIAL, discoverBuildingGeometry } from "@permitzip/bim-pack-civil";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import {
  POND_WATER,
  POOL_WATER,
  WATER_FEATURES_3D,
  WATER_FEATURES_GROUP,
  WATER_FEATURES_PLAN,
  WATER_FEATURES_SECTION,
  WATER_FEATURES_SHEET,
} from "../src/seed/showcase-water-features";

const WATER_IDS = [CIVIL_MATERIAL.waterPool, CIVIL_MATERIAL.waterPond, CIVIL_MATERIAL.waterFountain, CIVIL_MATERIAL.waterRetention];

/** The water symbol: short, level, screened dashes. */
function waterDashes(prims: readonly Primitive[]): Array<Extract<Primitive, { kind: "line" }>> {
  return prims.filter((p): p is Extract<Primitive, { kind: "line" }> => p.kind === "line" && p.tone === "halftone" && Math.abs(p.a.y - p.b.y) < 1e-6 && Math.abs(p.b.x - p.a.x) > 0.5 && Math.abs(p.b.x - p.a.x) <= 3.0001);
}

describe("Showcase A-1095: water features", () => {
  const model = createShowcaseDemoModel();
  const inPacks = <T,>(fn: () => T): T => withModelStatePacks(model, fn);

  it("registers four water materials: water pattern, IOR 1.33, see-through, the plan water symbol", () => {
    inPacks(() => {
      const water = allMaterials().filter((m) => m.pattern === "water");
      expect(water.map((m) => m.id).sort()).toEqual([...WATER_IDS].sort());
      for (const m of water) {
        expect(m).toMatchObject({ ior: 1.33, supportsPlacement: false, surfaceHatch: "water", planCutHatch: "none", densityKgPerM3: 998 });
        expect(m.transmission).toBeGreaterThan(0);
        expect(m.planarReflection).toBeUndefined();
      }
      expect(materialRowProblems(water)).toEqual([]);
      expect(WATER_IDS.map((id) => materialOf(id)?.ripples)).toEqual(["gentle", "still", "agitated", "still"]);
      // Clear pool water sees through to its floor; turbid stormwater barely does.
      expect(materialOf(CIVIL_MATERIAL.waterPool)!.transmission!).toBeGreaterThan(materialOf(CIVIL_MATERIAL.waterPond)!.transmission!);
      expect(materialOf(CIVIL_MATERIAL.waterPond)!.transmission!).toBeGreaterThan(materialOf(CIVIL_MATERIAL.waterRetention)!.transmission!);
    });
  });

  it("keeps the site prisms out of building area, floor schedules and architectural floor prices after reopening", () => {
    const entries = Object.entries(model.elements).filter(([id, el]) => id.startsWith("a1095-") && el.kind === "slab");
    expect(entries).toHaveLength(6);
    const elements = JSON.parse(JSON.stringify(Object.fromEntries(entries))) as ModelState["elements"];
    inPacks(() => {
      const index = buildClassIndex(activeClassRegistry(), { elements });
      expect(index.elementsOf("arch.slab")).toHaveLength(0);
      expect(index.elementsOf(CIVIL_CLASS.waterBody).map((el) => el.id).sort()).toEqual([POND_WATER, POOL_WATER]);
      expect(discoverBuildingGeometry({ elements })).toMatchObject({ totalGfaSqFt: 0, buildingFootprintSqFt: 0 });
      const changes = quantityDeltasBetween({}, elements, Object.keys(elements));
      expect(changes).toHaveLength(3);
      expect(changes.find((q) => q.group === "class:civil.water_body")).toMatchObject({ measure: "qto.volume", unit: "m3", delta: expect.closeTo(47.771, 3) });
      const source: CostSourceDef = {
        id: "test.floors", party: { kind: "company", id: "test", label: "Test" }, basis: "estimate", currency: "USD",
        effectiveDate: "2026-01-01", visibility: { kind: "party_only" },
        rates: () => [{ classId: "arch.slab", measure: "qto.area", per: "m2", unitRate: { minor: 10000, currency: "USD" },
          provenance: { ownedBy: { party: "test" }, source: "Test floor price", date: "2026-01-01" } }],
      };
      const priced = priceTakeoff({ ...model, elements }, source.id, "test", { sources: [source] });
      expect(priced.lines).toHaveLength(0);
      expect(priced.total.minor).toBe(0);
    });
  });

  it("builds each body as a basin floor with a water slab whose top is the water line", () => {
    const pool = model.elements[POOL_WATER];
    const pond = model.elements[POND_WATER];
    // Each slab's top is its water line: 6 in. under the deck, 4 in. under the lawn.
    expect(pool).toMatchObject({ kind: "slab", placement: { offsetMm: -152, vertical: "top" }, values: { "material.id": CIVIL_MATERIAL.waterPool } });
    expect(pond).toMatchObject({ kind: "slab", placement: { offsetMm: -102, vertical: "top" }, values: { "material.id": CIVIL_MATERIAL.waterPond } });
    // The pool water reaches the tiled floor 5'-0" down: 4'-6" of water under 6 in. of freeboard.
    expect(pool).toMatchObject({ thickness: 1372 });
    expect(model.elements["a1095-pool-floor"]).toMatchObject({ placement: { offsetMm: -1524 }, values: { "material.id": "architecture.ceramic_tile" } });
    inPacks(() => expect(resolveElementFaceMaterials(model, pool!).top?.id).toBe(CIVIL_MATERIAL.waterPool));
    expect(model.elements[WATER_FEATURES_GROUP]).toMatchObject({ entry: { defaultVisibility: "hide" } });
    // The realistic view's crop box reaches below the pool floor, so the basins aren't cut away.
    const view = model.elements[WATER_FEATURES_3D];
    const box = view?.kind === "view" ? view.props?.cropBox3d : undefined;
    expect(box).toBeDefined();
    expect(box!.center.z - box!.halfSize.z).toBeLessThan(-1524 - 203);
  });

  const dry = (id: string) => (m: ModelState): ModelState => {
    const r = withUpgradePolicy(() => true, () => executeCommand(m, { type: "set_element_values", elementIds: [id], values: { "material.id": CIVIL_MATERIAL.concreteSidewalk } }));
    if (!r.ok) throw new Error(r.error.message);
    return r.model;
  };
  const noPool = dry(POOL_WATER)(model);
  const neither = dry(POND_WATER)(noPool);
  const scene = (m: ModelState, viewId: string) => withModelStatePacks(m, () => buildViewScene(m, viewId).scene.primitives);

  it("draws the water symbol inside both bodies of water in plan, and none once the water is concrete", () => {
    const dashes = waterDashes(scene(model, WATER_FEATURES_PLAN));
    // 24 x 12 ft pool + the pond at 1/8" = 1'-0": rows 3 mm apart, a 3 mm dash every 9 mm.
    expect(dashes.length).toBeGreaterThan(60);
    expect(dashes.length).toBeLessThan(400);
    const poolDashes = dashes.length - waterDashes(scene(noPool, WATER_FEATURES_PLAN)).length;
    expect(poolDashes).toBeGreaterThan(30);
    expect(waterDashes(scene(neither, WATER_FEATURES_PLAN))).toHaveLength(0);
  });

  it("cuts water in section as water: no poché, a water line with its symbol", () => {
    const fills = (prims: readonly Primitive[]) => prims.filter((p) => p.kind === "fill").length;
    const mediums = (prims: readonly Primitive[]) => prims.filter((p) => p.kind === "line" && p.pen === "medium").length;
    const wet = scene(model, WATER_FEATURES_SECTION);
    const solid = scene(neither, WATER_FEATURES_SECTION);
    // The two water slabs are poché once they are concrete, and not while they are water.
    expect(fills(solid)).toBeGreaterThan(fills(wet));
    // Each body's water line is a medium line; concrete has none.
    expect(mediums(wet) - mediums(solid)).toBeGreaterThanOrEqual(2);
  });

  it("puts the plan and the section on A-1095 inside the sheet", () => {
    expect(model.elements[WATER_FEATURES_SHEET]).toMatchObject({ kind: "sheet", number: "A-1095", title: "WATER FEATURES" });
    expect(storedViewportOverhangs(model, ["vp-a1095-plan", "vp-a1095-section"])).toEqual([]);
  });
});
