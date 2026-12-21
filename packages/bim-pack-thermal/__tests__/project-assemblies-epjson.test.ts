// SPDX-License-Identifier: Apache-2.0
/**
 * @jest-environment node
 *
 * A model's own materials and layer sets reach the EnergyPlus compiler with no
 * catalogue passed: an exterior wall given a project layer set compiles as
 * that assembly, each layer an EnergyPlus `Material` with the project
 * material's conductivity, density and specific heat; a project material's
 * solar reflectance and thermal emittance (a cool-roof figure) set the
 * surface absorptances.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { executeCommand, extractModelAnalyticalBoundaries, withUpgradePolicy, type Command, type ModelState } from "@permitzip/bim-kernel";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { compileModelToEpJson, extractThermalEnvelopeAndAssumptions, extractMassBearingMaterialProps, validateEpJsonDocument } from "../src";

const run = (model: ModelState, command: unknown): ModelState => {
  const applied = withUpgradePolicy(() => true, () => executeCommand(model, command as Command));
  if (!applied.ok) throw new Error(applied.error.message);
  return applied.model;
};

describe("project assemblies in the EnergyPlus compile", () => {
  const base = createShowcaseDemoModel("project-assemblies-epjson");
  const wallId = withModelStatePacks(base, () => {
    for (const space of extractModelAnalyticalBoundaries(base).spaces) {
      const s = space.surfaces.find((x) => x.category === "exterior_wall" && x.sourceElementId);
      if (s?.sourceElementId) return s.sourceElementId;
    }
    throw new Error("Showcase has no exterior wall surface");
  });

  let model = run(base, {
    type: "save_catalog_entry",
    entry: { type: "material", id: "project.stucco_test", name: "Stucco (test)", color: "#f2efe8", thermalConductivityWPerMK: 0.72, densityKgPerM3: 1860, specificHeatJPerKgK: 840, solarReflectance: 0.8, thermalEmittance: 0.88, reflectance: 0.75 },
  });
  model = run(model, {
    type: "save_catalog_entry",
    entry: { type: "material", id: "project.xps_test", name: "XPS (test)", color: "#b9d7ef", thermalConductivityWPerMK: 0.0288, densityKgPerM3: 30, specificHeatJPerKgK: 1500, thermalEmittance: 1 },
  });
  model = run(model, {
    type: "save_catalog_entry",
    entry: {
      type: "material_layer_set",
      id: "project.ci_wall_test",
      name: "Stucco, ci, CMU (test)",
      layers: [
        { materialId: "project.stucco_test", thicknessMm: 22, function: "finish" },
        { materialId: "project.xps_test", thicknessMm: 50.8, function: "insulation" },
        { materialId: "architecture.cmu_concrete", thicknessMm: 194, function: "structure" },
      ],
    },
  });
  model = run(model, { type: "set_element_values", elementIds: [wallId], values: { "material.layer_set": "project.ci_wall_test" } });

  it("compiles the wall as the project layer set with each project material's thermal data", () => {
    const compiled = withModelStatePacks(model, () => compileModelToEpJson(model));
    expect(validateEpJsonDocument(compiled.epJson).errors).toEqual([]);
    const doc = compiled.epJson as Record<string, Record<string, Record<string, unknown>>>;
    // The Showcase wall type also specifies R 4.18. Keep the three real layers
    // and verify the residual required to reach that authored value.
    const wall = [...compiled.surfaceThermalAssemblies.values()].find((a) => a.layerSetId === "project.ci_wall_test");
    expect(wall?.authoredTarget).toBe(true);
    expect(wall?.materialRSiM2KPerW).toBeCloseTo(4.18, 3);
    expect(wall?.layers.map((l) => l.materialId)).toEqual(["project.stucco_test", "project.xps_test", "architecture.cmu_concrete", undefined]);
    const construction = doc.Construction?.[wall!.constructionName];
    expect(construction).toEqual({
      outside_layer: wall!.layers[0]!.epMaterialName,
      layer_2: wall!.layers[1]!.epMaterialName,
      layer_3: wall!.layers[2]!.epMaterialName,
      layer_4: wall!.layers[3]!.epMaterialName,
    });
    expect(doc["Material:NoMass"]?.[String(construction?.layer_4)]?.thermal_resistance).toBeCloseTo(2.157, 3);
    const materials = Object.entries(doc.Material ?? {});
    const stucco = materials.find(([name]) => name.includes("project.stucco_test"))?.[1];
    const xps = materials.find(([name]) => name.includes("project.xps_test"))?.[1];
    expect(stucco).toMatchObject({ conductivity: 0.72, density: 1860, specific_heat: 840, solar_absorptance: 0.2, thermal_absorptance: 0.88, visible_absorptance: 0.25 });
    // A project material accepts 1, but the compiled EnergyPlus Material N5 must stay below it.
    expect(xps).toMatchObject({ conductivity: 0.0288, density: 30, specific_heat: 1500, thermal_absorptance: 0.99999, solar_absorptance: 0.7, visible_absorptance: 0.7 });
    // The same model without the layer set compiles no such construction.
    const plain = withModelStatePacks(base, () => compileModelToEpJson(base));
    expect([...plain.surfaceThermalAssemblies.values()].some((a) => a.layerSetId === "project.ci_wall_test")).toBe(false);
  });

  it("holds the envelope check when a conductivity-only layer is below the NoMass resistance minimum", () => {
    const materialId = "project.thin_test";
    const id = "project.thin_set";
    let thin = run(base, {
      type: "save_catalog_entry",
      entry: { type: "material", id: materialId, name: "Film", color: "#808080", thermalConductivityWPerMK: 1 },
    });
    thin = run(thin, {
      type: "save_catalog_entry",
      entry: { type: "material_layer_set", id, name: "Film and board", layers: [
        { materialId, thicknessMm: 0.5, function: "finish" },
        { materialId, thicknessMm: 1.25, function: "finish" },
      ] },
    });
    thin = run(thin, { type: "set_element_values", elementIds: [wallId], values: { "material.layer_set": id } });
    const report = withModelStatePacks(thin, () => extractThermalEnvelopeAndAssumptions(thin));
    const assembly = [...report.compiled.surfaceThermalAssemblies.values()].find((a) => a.layerSetId === id)!;
    expect(assembly.layers[0]).toMatchObject({ thicknessM: 0.0005, epObject: { thermal_resistance: 0.001 } });
    expect(assembly.layers[1]).toMatchObject({ thicknessM: 0.00125, epObject: { thermal_resistance: 0.00125 } });
    expect(assembly.warnings.join(" ")).toContain("Material:NoMass minimum");
    expect(report.assemblies.find((a) => a.epConstructionName === assembly.constructionName))
      .toMatchObject({ compliance: "N/A", codeLimit: "Not checked (minimum resistance)" });
  });

  it.each([
    [undefined, 0.9],
    [0, 0.05],
    [0.02, 0.02],
    [0.87654, 0.87654],
    [0.9995, 0.9995],
    [0.99999, 0.99999],
    [1, 0.99999],
  ] as const)("maps emittance %s to EnergyPlus thermal absorptance %s without changing solar or visible defaults", (thermalEmittance, expected) => {
    const props = extractMassBearingMaterialProps({
      id: "x", name: "x", color: "#808080", thermalConductivityWPerMK: 1, densityKgPerM3: 2000, specificHeatJPerKgK: 900,
      ...(thermalEmittance !== undefined ? { thermalEmittance } : {}),
    });
    expect(props).toMatchObject({ solarAbsorptance: 0.7, visibleAbsorptance: 0.7, thermalAbsorptance: expected });
  });
});
