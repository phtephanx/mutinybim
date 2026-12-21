/**
 * Project materials and assemblies: a model's own finishes and layered
 * wall and roof types, made in the moment with no add-on and no code change.
 *
 * The script saves five project materials (render look plus thermal data),
 * builds two project layer sets from them and from add-on materials:
 *
 * 1. a white stucco on CMU wall with continuous insulation outboard of the
 *    block, checked against a declared continuous-insulation target;
 * 2. a cool roof: a white single-ply membrane over polyiso on a concrete
 *    deck, checked against declared solar reflectance and emittance targets.
 *
 * It draws a small sample pavilion (four walls and a flat roof) off to the
 * side of whatever is in the model, assigns the two assemblies, and reports
 * each assembly's R-value and U-factor from the materials' conductivity
 * (ISO 6946 with air films). The walls render with the stucco and the roof
 * with the membrane: the outer layer of the assembly is the surface.
 *
 * Last it builds the library save body for the stucco: what "Save to my
 * library" in the Material panel sends, with the credit and licence and
 * nothing about this project. A script never writes a library itself.
 *
 * The targets below are declared inputs for the example, not code values:
 * take the figures from the energy code the project's jurisdiction adopted.
 *
 * Run it: `npm run example -- project-materials-assemblies`.
 */
import { building, defineScript, rendering, units } from "@permitzip/bim-script";

const { m, mm, in: inch } = units;

/** Declared targets (illustrative): verify against the adopted energy code. */
const TARGETS = { wallContinuousInsulationR: 5, roofSolarReflectance: 0.65, roofThermalEmittance: 0.75 } as const;
const CREDIT = { author: "Example designer", license: "Apache-2.0" } as const;

/** The pavilion sits west of x = -40 m so it never lands on an existing building. */
const at = (x: number, y: number) => ({ x: m(-52 + x), y: m(y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: m(0) });

    // 1. The project's own materials. Colours, roughness and a procedural pattern at a real tile size for the
    //    renderer; conductivity (or R per inch, as data sheets print it), density and specific heat for energy.
    const stucco = rendering.defineMaterial(ctx, {
      id: "project.white_stucco", name: "White lime stucco, sand finish", category: "finish",
      color: "#f1ede4", roughness: 0.92, pattern: "concrete", tile: m(1.2), relief: 0.6,
      rPerInch: 0.2, densityKgPerM3: 1860, specificHeatJPerKgK: 840, solarReflectance: 0.78, thermalEmittance: 0.9,
      provenance: CREDIT,
    });
    const barrier = rendering.defineMaterial(ctx, {
      id: "project.fluid_air_barrier", name: "Fluid-applied air barrier", category: "membrane",
      color: "#3d5a80", roughness: 0.6, thermalConductivityWPerMK: 0.2, densityKgPerM3: 1100, specificHeatJPerKgK: 1500,
    });
    const xps = rendering.defineMaterial(ctx, {
      id: "project.xps_ci", name: "XPS continuous insulation board", category: "insulation",
      color: "#9fc6e8", roughness: 0.8, pattern: "insulation", rPerInch: 5, densityKgPerM3: 30, specificHeatJPerKgK: 1500,
    });
    const membrane = rendering.defineMaterial(ctx, {
      id: "project.cool_roof_membrane", name: "White single-ply cool roof membrane", category: "roofing",
      color: "#f4f6f5", roughness: 0.55, thermalConductivityWPerMK: 0.16, densityKgPerM3: 1200, specificHeatJPerKgK: 1500,
      solarReflectance: 0.82, thermalEmittance: 0.9, provenance: CREDIT,
    });
    const polyiso = rendering.defineMaterial(ctx, {
      id: "project.polyiso_roof", name: "Polyiso roof insulation", category: "insulation",
      color: "#e8d9a8", roughness: 0.85, pattern: "insulation", rPerInch: 5.7, densityKgPerM3: 32, specificHeatJPerKgK: 1470,
    });

    // 2. Two assemblies, exterior (or top) layer first. Layers may mix project and add-on materials.
    const wallSet = rendering.defineLayerSet(ctx, {
      id: "project.stucco_cmu_ci", name: "White stucco, 1.5 in. XPS ci, 8 in. CMU",
      layers: [
        { material: stucco, thickness: mm(22), function: "finish" },
        { material: xps, thickness: inch(1.5), function: "insulation" },
        { material: barrier, thickness: mm(1), function: "air_barrier" },
        { material: "architecture.cmu_concrete", thickness: mm(194), function: "structure" },
        { material: "architecture.gypsum_partition", thickness: mm(16), function: "finish" },
      ],
      provenance: CREDIT,
    });
    const roofSet = rendering.defineLayerSet(ctx, {
      id: "project.cool_roof_polyiso", name: "Cool roof, 4 in. polyiso, concrete deck",
      layers: [
        { material: membrane, thickness: mm(1.5), function: "membrane" },
        { material: polyiso, thickness: inch(4), function: "insulation" },
        { material: "architecture.concrete_slab", thickness: mm(150), function: "structure" },
      ],
      provenance: CREDIT,
    });

    // 3. A sample pavilion with both assemblies on it.
    const corners = [at(0, 0), at(12, 0), at(12, 8), at(0, 8)];
    const walls = corners.map((from, i) => building.wall(ctx, { level, from, to: corners[(i + 1) % 4]!, height: m(3.6), thickness: mm(255) }));
    const roof = building.roof(ctx, { level, form: "flat", points: corners, baseOffset: m(3.6), thickness: mm(250) });
    rendering.setLayerSet(ctx, walls, wallSet);
    rendering.setLayerSet(ctx, roof, roofSet);

    // 4. R and U from the materials, and the declared targets.
    const wall = building.assemblyThermal(ctx, wallSet);
    const roofR = building.assemblyThermal(ctx, roofSet);
    const ci = building.assemblyThermal(ctx, [{ materialId: xps, thickness: inch(1.5) }], { includeAirFilms: false });
    if (ci.rImperial === null) {
      throw new Error(`Cannot check continuous insulation until conductivity is supplied for ${ci.missingThermalMaterials.join(", ")}.`);
    }
    const cool = rendering.material(ctx, membrane);
    const checks = {
      wallContinuousInsulation: { rImperial: ci.rImperial, target: TARGETS.wallContinuousInsulationR, meets: ci.rImperial >= TARGETS.wallContinuousInsulationR },
      roofSolarReflectance: { value: cool?.solarReflectance, target: TARGETS.roofSolarReflectance, meets: (cool?.solarReflectance ?? 0) >= TARGETS.roofSolarReflectance },
      roofThermalEmittance: { value: cool?.thermalEmittance, target: TARGETS.roofThermalEmittance, meets: (cool?.thermalEmittance ?? 0) >= TARGETS.roofThermalEmittance },
    };
    if (!Object.values(checks).every((c) => c.meets)) throw new Error(`An assembly misses its declared target: ${JSON.stringify(checks)}`);

    ctx.report("Assemblies", {
      wall: { id: wallSet, rImperial: wall.rImperial, uValueImperial: wall.uValueImperial, missing: wall.missingThermalMaterials },
      roof: { id: roofSet, rImperial: roofR.rImperial, uValueImperial: roofR.uValueImperial, missing: roofR.missingThermalMaterials },
      checks,
      note: "Targets are declared inputs for this example; verify each against the adopted energy code.",
    });
    ctx.report("Project materials", rendering.materials(ctx, { query: "project." }).map((x) => ({ id: x.id, name: x.name, k: x.thermalConductivityWPerMK })));

    // 5. What "Save to my library" sends for the stucco: the definition, credit and licence, never this project.
    ctx.report("Library entry", rendering.libraryEntry(ctx, stucco));

    const rating = (r: number | null) => r === null ? "R-value unknown" : `R-${r}`;
    ctx.label(`Project assemblies: stucco ci wall ${rating(wall.rImperial)}, cool roof ${rating(roofR.rImperial)}`);
    ctx.note({ publicNote: "Saves five project materials and two project assemblies, and draws a sample pavilion that uses them." });
  },
});
