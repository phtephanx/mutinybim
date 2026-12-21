/**
 * Water features: a pool, a raised fountain basin and a pond, with water as a
 * material.
 *
 * Every body of water is built the same way: a basin floor, and over it a
 * slab of water whose TOP IS THE WATER LINE (its `baseOffset`) and whose
 * thickness is the depth down to the floor. The class civil.water_body
 * measures its volume separately from building floors. A water material on that
 * slab controls its appearance:
 * - realistic 3D views see through it (index of refraction 1.33) to the
 *   basin floor, tinted with depth, and reflect the sky off it;
 * - shaded views draw it a flat water colour;
 * - plans draw the water symbol inside it, sections cut it from the water
 *   line down.
 *
 * Water materials (`rendering.materials(ctx, { pattern: "water" })`):
 *   civil.water_pool       clear, treated: the tile floor shows through
 *   civil.water_pond       natural, still, darker and more reflective
 *   civil.water_fountain   agitated surface
 *   civil.water_retention  turbid stormwater
 *
 * A rectangular pool may also take `rendering.setMaterialPlanarReflection`
 * for a mirror reflection; leave it off an irregular pond (the reflection is
 * drawn over the pond's bounding rectangle).
 *
 * Run it: `npm run example -- water-features`.
 */
import { building, defineScript, documents, rendering, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const water = rendering.materials(ctx, { pattern: "water" });

    // Pool: a 24 x 12 ft hole in a concrete deck, its tiled floor 5'-0" down, tiled basin walls round it.
    const pool = [at(6, 8), at(30, 8), at(30, 20), at(6, 20)];
    building.floor(ctx, { level, classId: "civil.site_surface", points: [at(0, 0), at(36, 0), at(36, 28), at(0, 28)], holes: [pool], thickness: inch(6), material: "civil.concrete_sidewalk", mark: "POOL DECK" });
    building.floor(ctx, { level, classId: "civil.basin_base", points: pool, baseOffset: ft(-5), thickness: inch(8), material: "architecture.ceramic_tile", mark: "POOL FLOOR" });
    building.walls(ctx, {
      level, closed: true, thickness: inch(8), material: "architecture.ceramic_tile",
      // Centred 4 in. outside the edge, so the inner face is the pool's edge; from the floor up to the deck's underside.
      points: [at(5 + 8 / 12, 7 + 8 / 12), at(30 + 4 / 12, 7 + 8 / 12), at(30 + 4 / 12, 20 + 4 / 12), at(5 + 8 / 12, 20 + 4 / 12)],
      base: { offset: ft(-5) }, height: inch(54),
    });
    // The water: top 6 in. below the deck (the water line), 4'-6" deep to the floor.
    const poolWater = building.floor(ctx, { level, classId: "civil.water_body", points: pool, baseOffset: inch(-6), thickness: inch(54), mark: "POOL WATER" });
    rendering.setMaterial(ctx, poolWater, "civil.water_pool");

    // Fountain: a raised round basin 8 ft across, its rim 18 in. up, the water 2 in. under the rim.
    const ring = (r: number) => Array.from({ length: 16 }, (_, i) => at(44 + r * Math.cos((i / 16) * 2 * Math.PI), 14 + r * Math.sin((i / 16) * 2 * Math.PI)));
    building.floor(ctx, { level, classId: "civil.basin_base", points: ring(4), thickness: inch(6), material: "civil.concrete_sidewalk", mark: "FOUNTAIN FLOOR" });
    building.walls(ctx, { level, points: ring(4 + 4 / 12), closed: true, thickness: inch(8), height: inch(18), material: "civil.cmu_masonry" });
    const fountainWater = building.floor(ctx, { level, classId: "civil.water_body", points: ring(4), baseOffset: inch(16), thickness: inch(16), mark: "FOUNTAIN WATER" });
    rendering.setMaterial(ctx, fountainWater, "civil.water_fountain");

    // Pond: a gravel bottom under still water, 4 in. below the lawn; the lawn's edge is the bank.
    const pond = [at(54, 8), at(62, 6), at(68, 10), at(67, 18), at(60, 22), at(53, 19), at(51, 13)];
    building.floor(ctx, { level, classId: "civil.site_surface", points: [at(50, 0), at(72, 0), at(72, 28), at(50, 28)], holes: [pond], thickness: ft(3.5), material: "civil.turf_lawn", mark: "LAWN" });
    building.floor(ctx, { level, classId: "civil.basin_base", points: pond, baseOffset: inch(-40), thickness: inch(6), material: "civil.crushed_stone", mark: "POND BOTTOM" });
    const pondWater = building.floor(ctx, { level, classId: "civil.water_body", points: pond, baseOffset: inch(-4), thickness: ft(3), mark: "POND WATER" });
    rendering.setMaterial(ctx, pondWater, "civil.water_pond");

    // A plan deep enough to see the pool floor, and a realistic view over the deck.
    documents.planView(ctx, { level, name: "Water features plan", scale: 96, viewBottom: ft(-6) });
    rendering.realisticView(ctx, { name: "Water features — realistic", eye: [ft(10), ft(-24), ft(22)], target: [ft(40), ft(14), ft(-2)], fovDeg: 50, lightingPreset: "afternoon" });

    ctx.report("Water materials", water.map((m) => ({ id: m.id, name: m.name, ior: m.ior, transmission: m.transmission, ripples: m.ripples, supportsPlacement: m.supportsPlacement })));
    ctx.report("Water slabs", { pool: poolWater, fountain: fountainWater, pond: pondWater });
    ctx.note({ publicNote: "A pool, a fountain basin and a pond, each a basin floor under a water slab at its water line." });
    ctx.label("Water features: pool, fountain and pond with water materials");
  },
});
