/** @jest-environment node */
import {
  DEFAULT_SETTINGS,
  builtinPartType,
  builtinPartTypes,
  executeCommand,
  localBounds,
  materialOf,
  partTypeImportReport,
  partTypeIssues,
  resolveGeometry,
  resolveSymbol,
  validateModel,
  type ModelState,
  type ParamValue,
  type PartTypeDefinition,
  type ResolvedPrimitive,
} from "@permitzip/bim-kernel";
import { PackSet, withPackSet } from "@permitzip/bim-pack";
import {
  CIVIL_EMISSIVE_MATERIAL_IDS,
  CIVIL_LANDSCAPE_PART_TYPE_ROWS,
  CIVIL_MATERIAL,
  CIVIL_MATERIALS,
  CIVIL_PACK,
  LANDSCAPE_PART_TYPE_ID,
  landscapePartType,
} from "../src";

const SET = PackSet.create([CIVIL_PACK]);
const inSet = <R>(fn: () => R): R => withPackSet(SET, fn);
const FT = 304.8;
const IN = 25.4;

const bounds = (def: PartTypeDefinition, values: Record<string, ParamValue> = {}) => localBounds(resolveGeometry(def, values));
const height = (def: PartTypeDefinition, values: Record<string, ParamValue> = {}) => bounds(def, values).max[2];
const of = (def: PartTypeDefinition, material: string, values: Record<string, ParamValue> = {}) => resolveGeometry(def, values).filter((g) => g.material === material);

/** Where a resolved solid starts: a lying extrusion's section centroid at its first end, in the part's frame. */
function startOf(g: ResolvedPrimitive): [number, number, number] {
  if (g.kind !== "lying_extrusion" || !g.frame) throw new Error(`not an oriented blade: ${g.kind}`);
  const cy = g.section.reduce((s, p) => s + p.y, 0) / g.section.length;
  const cz = g.section.reduce((s, p) => s + p.z, 0) / g.section.length;
  const { x, y, z } = g.frame;
  return [0, 1, 2].map((i) => g.x * x[i]! + cy * y[i]! + cz * z[i]!) as [number, number, number];
}

describe("landscape library: the Civil add-on's built-in site parts", () => {
  it("offers all 17 types on kernel.part_type, each a clean, placeable definition", () => {
    const offered = inSet(() => builtinPartTypes()).filter((e) => e.id.startsWith("builtin:civil-"));
    expect(offered.map((e) => e.id).sort()).toEqual(Object.values(LANDSCAPE_PART_TYPE_ID).sort());
    expect(new Set(offered.map((e) => e.id)).size).toBe(17);
    for (const { id, definition } of offered) {
      expect([id, partTypeIssues(definition)]).toEqual([id, []]);
      expect([id, partTypeImportReport(definition).problems]).toEqual([id, []]);
      expect(definition.source).toMatchObject({ kind: "builtin" });
      expect(definition.symbol.length).toBeGreaterThan(0);
      expect(definition.geometry.length).toBeLessThanOrEqual(64);
      const model: ModelState = { modelId: "landscape", revision: 0 as ModelState["revision"], elements: {}, connections: [], settings: DEFAULT_SETTINGS };
      const placed = inSet(() => {
        const level = executeCommand(model, { type: "create_level", levelId: "l1", name: "Site", elevationMm: 0 });
        if (!level.ok) throw new Error(level.error.message);
        return executeCommand(level.model, { type: "place_part", levelId: "l1", typeId: id, partId: "p", partType: definition, position: { x: 0, y: 0 }, offsetMm: 0 });
      });
      if (!placed.ok) throw new Error(`${id}: ${placed.error.message}`);
      expect([id, inSet(() => validateModel(placed.model))]).toEqual([id, []]);
    }
  });

  it("hosts every part on the floor or site grade, the pool light on a pool wall", () => {
    for (const { entry } of CIVIL_LANDSCAPE_PART_TYPE_ROWS) {
      expect([entry.id, entry.definition.hosting]).toEqual([entry.id, entry.id === LANDSCAPE_PART_TYPE_ID.poolLight ? "wall_face" : "floor"]);
    }
  });

  it("builds every solid from a registered material, and never stores a cost", () => {
    for (const { entry } of CIVIL_LANDSCAPE_PART_TYPE_ROWS) {
      for (const g of resolveGeometry(entry.definition)) expect([entry.id, g.material && inSet(() => materialOf(g.material!))?.id]).toEqual([entry.id, g.material]);
      const params = [...entry.definition.typeParams, ...entry.definition.instanceParams].map((p) => p.name);
      expect(params.filter((n) => /cost|price/.test(n))).toEqual([]);
    }
  });

  describe("palms", () => {
    const royal = landscapePartType("royalPalm");

    it("stand on a clear trunk of the height asked, crownshaft above it, fronds from the crown", () => {
      // Default 20 ft clear trunk, 1800 mm crownshaft; the crown starts 80 mm into the shaft's top.
      const trunk = of(royal, CIVIL_MATERIAL.palmTrunkSmooth).find((g) => g.kind === "cylinder" && g.radius === 250)!;
      expect(trunk.kind === "cylinder" && trunk.center[2] + trunk.height / 2).toBeCloseTo(20 * FT, 6);
      const shaft = of(royal, CIVIL_MATERIAL.palmCrownshaft)[0]!;
      expect(shaft.kind === "cylinder" && [shaft.center[2] - shaft.height / 2, shaft.center[2] + shaft.height / 2]).toEqual([20 * FT, 20 * FT + 1800]);
      const fronds = of(royal, CIVIL_MATERIAL.foliagePalm);
      expect(fronds).toHaveLength(24);
      const crown = 20 * FT + 1800 - 80;
      for (const stalk of fronds.filter((_, i) => i % 2 === 0)) {
        const [x, y, z] = startOf(stalk);
        expect(Math.hypot(x, y)).toBeLessThan(1e-3);
        expect(z).toBeCloseTo(crown, 3);
      }
      // Each blade picks up where its stalk ends.
      for (let i = 0; i < fronds.length; i += 2) {
        const stalk = fronds[i]!;
        if (stalk.kind !== "lying_extrusion" || !stalk.frame) throw new Error("stalk");
        const s = startOf(stalk);
        const end = s.map((v, k) => v + stalk.length * stalk.frame!.x[k]!);
        startOf(fronds[i + 1]!).forEach((v, k) => expect(v).toBeCloseTo(end[k]!, 3));
      }
    });

    it("follow their trunk height and frond length parameters", () => {
      const tall = { trunk_height: 9000, frond_length: 4000 };
      expect(height(royal, tall) - height(royal)).toBeGreaterThan(9000 - 20 * FT - 1);
      const crown = 9000 + 1800 - 80;
      expect(startOf(of(royal, CIVIL_MATERIAL.foliagePalm, tall)[0]!)[2]).toBeCloseTo(crown, 3);
      const spread = (v: Record<string, ParamValue>) => bounds(royal, v).max[0] - bounds(royal, v).min[0];
      expect(spread({ frond_length: 4000 })).toBeGreaterThan(spread({ frond_length: 2000 }) + 2000);
    });

    it("carry their species, real trunk diameters and default sizes", () => {
      const rows = (["royalPalm", "sabalPalm", "foxtailPalm", "datePalm"] as const).map((k) => {
        const d = landscapePartType(k);
        const def = (n: string) => d.instanceParams.find((p) => p.name === n)?.default;
        return [d.typeValues.botanical_name, d.typeValues.trunk_diameter, def("trunk_height"), def("frond_length")];
      });
      expect(rows).toEqual([
        ["Roystonea regia", 500, 20 * FT, 12 * FT],
        ["Sabal palmetto", 350, 15 * FT, 8 * FT],
        ["Wodyetia bifurcata", 280, 12 * FT, 9 * FT],
        ["Phoenix dactylifera 'Medjool'", 600, 15 * FT, 15 * FT],
      ]);
    });

    it("draw a frond star in plan as wide as the crown reaches", () => {
      const plan = resolveSymbol(royal);
      const star = plan.find((s) => s.kind === "polyline");
      if (star?.kind !== "polyline") throw new Error("no crown star");
      const r = Math.max(...star.points.map((q) => Math.hypot(q.x, q.y)));
      const b = bounds(royal);
      expect(r).toBeCloseTo(Math.max(b.max[0], b.max[1], -b.min[0], -b.min[1]), -2);
      expect(plan.some((s) => s.kind === "circle" && s.radius === 250)).toBe(true);
    });
  });

  it("sizes the hedge, grass and tropical shrub from their parameters", () => {
    const hedge = landscapePartType("clippedHedge");
    const b = bounds(hedge, { length: 3000, width: 600, plant_height: 1200 });
    expect([b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2]]).toEqual([3000, 600, 1200]);
    expect(resolveSymbol(hedge, { length: 3000, width: 600 })[0]).toMatchObject({ kind: "rect", size: { x: 3000, y: 600 } });
    for (const key of ["ornamentalGrass", "tropicalShrub"] as const) {
      const d = landscapePartType(key);
      const h = (v: number) => height(d, { plant_height: v });
      expect(h(1500) / h(750)).toBeGreaterThan(1.9);
      expect(h(1500) / h(750)).toBeLessThan(2.1);
      expect(h(1000)).toBeGreaterThan(900);
      expect(h(1000)).toBeLessThan(1300);
    }
  });

  it("builds the amenities at real size", () => {
    const chaise = bounds(landscapePartType("chaiseLounge"));
    expect([chaise.max[0] - chaise.min[0], chaise.max[1] - chaise.min[1]]).toEqual([1980, 710]);
    expect(chaise.max[2]).toBeGreaterThan(800); // the raised back

    const umbrella = landscapePartType("marketUmbrella");
    const canopy = (open: boolean) => Math.max(...of(umbrella, CIVIL_MATERIAL.outdoorCanvas, { open }).map((g) => (g.kind === "cylinder" ? g.radius : 0)));
    expect(canopy(true)).toBeCloseTo(9 * FT / 2, 6);
    expect(canopy(false)).toBe(95);
    expect(height(umbrella, { open: true })).toBe(2580);
    expect(resolveSymbol(umbrella, { open: true }).filter((s) => s.kind === "circle").map((s) => s.kind === "circle" && s.radius)).toEqual([9 * FT / 2, 250, 30]);
    expect(resolveSymbol(umbrella, { open: false }).filter((s) => s.kind === "circle").map((s) => s.kind === "circle" && s.radius)).toEqual([140, 250, 30]);
    expect(resolveSymbol(umbrella, { open: false }).some((s) => s.kind === "line")).toBe(false);

    const cabana = bounds(landscapePartType("cabana"));
    expect(cabana.max[0] - cabana.min[0]).toBeCloseTo(10 * FT + 150, 6);
    expect(cabana.max[2]).toBeGreaterThan(8 * FT);

    const pit = landscapePartType("firePit");
    const body = of(pit, CIVIL_MATERIAL.castStone)[0]!;
    expect(body.kind === "cylinder" && [body.radius * 2, body.center[2] + body.height / 2]).toEqual([4 * FT, 400]);
    const ring = bounds(pit);
    // The bench is drawn through 20 points on each arc, so its outer face reaches within a chord of 7.5 ft + 230 mm.
    expect(ring.max[0]).toBeGreaterThan(7.5 * FT + 230 - 30);
    expect(ring.max[0]).toBeLessThanOrEqual(7.5 * FT + 230 + 1e-6);
    expect(ring.max[2]).toBeGreaterThan(450);
    expect(of(pit, CIVIL_MATERIAL.fireGlow).length).toBeGreaterThan(0);
  });

  it("builds scale figures at adult size", () => {
    expect(height(landscapePartType("standingFigure"))).toBe(1750);
    expect(height(landscapePartType("seatedFigure"))).toBe(1350);
    const standing = bounds(landscapePartType("standingFigure"));
    expect(standing.max[0] - standing.min[0]).toBe(600); // arms included
    // The seated figure's thighs rest on an 18 in. seat (the fire pit's bench) without sinking into it.
    const seated = resolveGeometry(landscapePartType("seatedFigure"));
    const thighs = seated.filter((g) => g.kind === "cylinder" && g.center[1] === -200);
    expect(thighs).toHaveLength(2);
    for (const g of thighs) if (g.kind === "cylinder") expect(g.center[2] - g.radius).toBeGreaterThanOrEqual(18 * IN);
  });

  it("mounts the pool light on the wall face, nothing behind it", () => {
    // Local +Y is out of the wall's finish face: the light stands off it and never enters the wall.
    const light = bounds(landscapePartType("poolLight"));
    expect(light.min[1]).toBeCloseTo(0, 6);
    expect(light.max[1]).toBeCloseTo(46, 6);
  });

  describe("dusk lighting", () => {
    it("registers five self-lit materials with a colour and an intensity the viewer reads", () => {
      const glow = CIVIL_MATERIALS.filter((m) => m.emissive !== undefined);
      expect(glow.map((m) => m.id).sort()).toEqual([...CIVIL_EMISSIVE_MATERIAL_IDS].sort());
      for (const m of glow) {
        expect(m.emissive).toMatch(/^#[0-9a-f]{6}$/);
        expect(m.emissiveIntensity).toBeGreaterThan(1);
        expect(inSet(() => materialOf(m.id))).toMatchObject({ emissive: m.emissive, emissiveIntensity: m.emissiveIntensity });
      }
      // 2700K is redder than 3000K (blackbody), the pool light bluer than both.
      const rgb = (id: string) => CIVIL_MATERIALS.find((m) => m.id === id)!.emissive!.slice(1).match(/../g)!.map((h) => parseInt(h, 16));
      expect(rgb(CIVIL_MATERIAL.uplight2700k)[2]).toBeLessThan(rgb(CIVIL_MATERIAL.uplight3000k)[2]!);
      expect(rgb(CIVIL_MATERIAL.poolLight)[2]).toBeGreaterThan(rgb(CIVIL_MATERIAL.poolLight)[0]!);
    });

    it("lights each lens with its own emissive material", () => {
      expect(of(landscapePartType("uplight2700k"), CIVIL_MATERIAL.uplight2700k)).toHaveLength(1);
      expect(of(landscapePartType("uplight3000k"), CIVIL_MATERIAL.uplight3000k)).toHaveLength(1);
      expect(of(landscapePartType("poolLight"), CIVIL_MATERIAL.poolLight)).toHaveLength(1);
      // The uplight lens sits just above grade; its housing is below it.
      const up = bounds(landscapePartType("uplight2700k"));
      expect([up.min[2], up.max[2]]).toEqual([-190, 16]);
    });

    it("hangs twelve bulbs along the span, sagging most at mid-span", () => {
      const lights = landscapePartType("stringLights");
      const v = { span: 6000, hang_height: 3000, sag: 400 };
      const bulbs = of(lights, CIVIL_MATERIAL.stringLightBulb, v).filter((g): g is Extract<ResolvedPrimitive, { kind: "cylinder" }> => g.kind === "cylinder");
      expect(bulbs).toHaveLength(12);
      expect(Math.min(...bulbs.map((b) => b.center[0]))).toBeCloseTo(-6000 / 2 + 6000 / 24, 3);
      const lowest = Math.min(...bulbs.map((b) => b.center[2]));
      // The bulbs either side of mid-span drop 4·t·(1 − t) of the sag, t = 5.5/12.
      expect(lowest).toBeCloseTo(3000 - 400 * 4 * (5.5 / 12) * (6.5 / 12) - 90, 3);
      expect(resolveSymbol(lights, v).filter((s) => s.kind === "circle")).toHaveLength(12);
    });
  });

  it("is what the library hands out by id", () => {
    expect(inSet(() => builtinPartType(LANDSCAPE_PART_TYPE_ID.firePit))?.definition).toBe(landscapePartType("firePit"));
    expect(IN).toBe(25.4);
  });
});
