/**
 * Landscape amenity deck at dusk: the Civil add-on's built-in planting,
 * amenity, scale figure and dusk light parts round a pool.
 *
 * Every part is a built-in, parametric type (`builtin:civil-…@1`) pinned into
 * the model when first placed. Each has real dimensions, its own materials,
 * a true-size plan symbol, and stands on the level or the slab it names:
 * - civil.plant: royal, sabal, foxtail and Medjool date palms (trunkHeight,
 *   frondLength), a clipped hedge (length, width, plantHeight), a clumping
 *   ornamental grass and a tropical broadleaf shrub (plantHeight);
 * - civil.groundcover: a planted area fill (a site surface of
 *   civil.groundcover) under the palms;
 * - civil.amenity: chaise lounges, a market umbrella open and one furled, a
 *   cabana and a fire pit in a curved bench;
 * - civil.scaleFigure: people standing and seated, for scale;
 * - civil.siteLight: in-grade uplights at 2700K and 3000K, a festoon of
 *   string lights and a pool light, whose lenses glow with the emissive
 *   materials `rendering.materials(ctx, { emissive: true })` lists. The
 *   viewer draws a surface's `emissive` colour at `emissiveIntensity`.
 *
 * Run it: `npm run example -- landscape-amenity-deck`.
 */
import { building, civil, defineScript, documents, rendering, units } from "@permitzip/bim-script";

const ft = units.ft;
const inch = units.in;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });

    // A concrete deck round a 24 x 12 ft pool, 5 ft deep, with tiled basin walls and water at its line.
    const pool = [at(10, 8), at(34, 8), at(34, 20), at(10, 20)];
    building.floor(ctx, { level, classId: "civil.site_surface", points: [at(0, 0), at(56, 0), at(56, 30), at(0, 30)], holes: [pool], thickness: inch(6), material: "civil.concrete_sidewalk", mark: "AMENITY DECK" });
    building.floor(ctx, { level, classId: "civil.basin_base", points: pool, baseOffset: ft(-5), thickness: inch(8), material: "architecture.ceramic_tile", mark: "POOL FLOOR" });
    const basin = building.walls(ctx, {
      level, closed: true, thickness: inch(8), material: "architecture.ceramic_tile",
      points: [at(9 + 8 / 12, 7 + 8 / 12), at(34 + 4 / 12, 7 + 8 / 12), at(34 + 4 / 12, 20 + 4 / 12), at(9 + 8 / 12, 20 + 4 / 12)],
      base: { offset: ft(-5) }, height: inch(54),
    });
    const water = building.floor(ctx, { level, classId: "civil.water_body", points: pool, baseOffset: inch(-6), thickness: inch(54), mark: "POOL WATER" });
    rendering.setMaterial(ctx, water, "civil.water_pool");

    // Planting: a groundcover bed along the back, the four palms staggered in it so no crown runs into
    // the next, a hedge behind them and shrubs between.
    const bed = civil.groundcover(ctx, { level, species: "Asiatic jasmine", points: [at(0, 30), at(56, 30), at(56, 44), at(0, 44)] });
    const spots = [[4, 33], [19, 41], [34, 33], [52, 41]] as const;
    const palms = [
      civil.plant(ctx, { species: "royal_palm", level, at: at(...spots[0]), trunkHeight: ft(20), frondLength: ft(9), mark: "RP-1" }),
      civil.plant(ctx, { species: "sabal_palm", level, at: at(...spots[1]), trunkHeight: ft(14), mark: "SP-1" }),
      civil.plant(ctx, { species: "foxtail_palm", level, at: at(...spots[2]), mark: "FP-1" }),
      civil.plant(ctx, { species: "date_palm", level, at: at(...spots[3]), trunkHeight: ft(16), frondLength: ft(11), mark: "DP-1" }),
    ];
    civil.plant(ctx, { species: "clipped_hedge", level, at: at(28, 45), length: ft(52), width: ft(2), plantHeight: ft(3.5), mark: "HG-1" });
    civil.plant(ctx, { species: "ornamental_grass", level, at: at(11.5, 37), plantHeight: ft(3), mark: "MG-1" });
    civil.plant(ctx, { species: "ornamental_grass", level, at: at(26.5, 37), plantHeight: ft(3), mark: "MG-2" });
    civil.plant(ctx, { species: "tropical_shrub", level, at: at(43, 37), plantHeight: ft(5), mark: "BP-1" });

    // Amenities: loungers along the pool, an umbrella open and one furled, a cabana and the fire pit.
    for (const [i, x] of [14, 19, 24].entries()) civil.amenity(ctx, { item: "chaise_lounge", level, at: at(x, 3.5), rotationDeg: 90, mark: `CL-${i + 1}` });
    civil.amenity(ctx, { item: "market_umbrella", level, at: at(16.5, 3.5), mark: "UM-1" });
    civil.amenity(ctx, { item: "market_umbrella", level, at: at(26.5, 3.5), open: false, mark: "UM-2" });
    civil.amenity(ctx, { item: "cabana", level, at: at(4.5, 14), mark: "CB-1" });
    const firePit = civil.amenity(ctx, { item: "fire_pit", level, at: at(46, 14), mark: "FP-A" });

    // People for scale: one standing at the pool's edge, one seated on the fire pit's bench.
    civil.scaleFigure(ctx, { pose: "standing", level, at: at(36, 6) });
    civil.scaleFigure(ctx, { pose: "seated", level, at: at(46, 14 + 7.5) });

    // Dusk lights: uplights under the palms, string lights over the fire pit, a pool light on the north wall.
    for (const [i, [x, y]] of spots.entries()) civil.siteLight(ctx, { item: i % 2 === 0 ? "uplight_2700k" : "uplight_3000k", level, at: at(x + 1.5, y) });
    civil.siteLight(ctx, { item: "string_lights", level, at: at(46, 14), span: ft(18), hangHeight: ft(9), sag: inch(12) });
    civil.siteLight(ctx, { item: "pool_light", level, onWall: { wall: basin.element(3), along: ft(12), toward: at(22, 14) }, height: inch(-24), mark: "PL-1" });

    documents.planView(ctx, { level, name: "Amenity deck plan", scale: 96, viewBottom: ft(-6) });
    rendering.realisticView(ctx, { name: "Amenity deck at dusk", eye: [ft(28), ft(-30), ft(16)], target: [ft(28), ft(18), ft(4)], fovDeg: 55, lightingPreset: "dusk" });

    const glow = rendering.materials(ctx, { emissive: true });
    ctx.report("Dusk materials", glow.map((m) => ({ id: m.id, emissive: m.emissive, emissiveIntensity: m.emissiveIntensity })));
    ctx.report("Placed", { bed, palms: palms.map((p) => p.id), firePit: firePit.id });
    ctx.note({ publicNote: "An amenity deck with palms, shrubs, groundcover, loungers, umbrellas, a cabana, a fire pit, scale figures and dusk lights." });
    ctx.label("Landscape amenity deck at dusk");
  },
});
