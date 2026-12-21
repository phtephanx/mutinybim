/**
 * @jest-environment node
 *
 * Sheet A-501: the model's own materials and envelope assemblies. The
 * finishes and layered types are project records saved in the Showcase (no
 * add-on), a sample pavilion uses them, and the sheet prints each
 * assembly's R and U worked out from the records.
 */
import {
  assemblyThermalSummary,
  buildSheetSceneFor,
  extractModelAnalyticalBoundaries,
  layerSetOf,
  projectLayerSets,
  projectMaterialRecordId,
  projectMaterials,
  resolveElementSurfaceMaterial,
  sceneToSvg,
  sheetProof,
  storedViewportOverhangs,
} from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { PROJECT_MATERIALS_SHOWCASE_SHEET, showcaseProjectMaterialsSheet } from "../src/seed/showcase-project-materials";

describe("Showcase A-501: project materials and envelope assemblies", () => {
  const model = createShowcaseDemoModel();
  const sheetId = PROJECT_MATERIALS_SHOWCASE_SHEET;

  it("saves the materials and layer sets as project records the kernel resolves", () => {
    const materials = projectMaterials(model).map((m) => m.id);
    expect(materials).toEqual(expect.arrayContaining(["project.white_stucco", "project.shellstone_veneer", "project.cypress_siding", "project.cement_tile", "project.pool_plaster", "project.xps_ci", "project.cool_roof_membrane"]));
    const a501 = ["project.cement_tile_terrace", "project.cool_roof_polyiso", "project.cypress_cmu_ci", "project.shellstone_cmu_ci", "project.stucco_cmu_ci"];
    // G-917's two came in from a synthetic IFC file, with no thermal data (an IFC layer set gives none).
    const sets = projectLayerSets(model).map((s) => s.id).sort();
    expect(sets).toEqual([...a501, "project.brick_cavity_wall_300", "project.concrete_floor_with_screed"].sort());
    for (const set of projectLayerSets(model).filter((s) => a501.includes(s.id))) expect(assemblyThermalSummary(set, { elements: model.elements }).missingThermalMaterials).toEqual([]);
  });

  it("renders each pavilion element with the outer layer of its assembly", () => {
    const surface = (id: string) => resolveElementSurfaceMaterial(model, model.elements[id]!)?.id;
    expect(layerSetOf(model.elements, model.elements["a501-wall-s"]!)?.id).toBe("project.stucco_cmu_ci");
    expect(surface("a501-wall-s")).toBe("project.white_stucco");
    expect(surface("a501-wall-e")).toBe("project.shellstone_veneer");
    expect(surface("a501-wall-w")).toBe("project.cypress_siding");
    expect(surface("a501-roof")).toBe("project.cool_roof_membrane");
    expect(surface("a501-terrace")).toBe("project.cement_tile");
    expect(surface("a501-pool")).toBe("project.pool_plaster");
  });

  it("keeps the pavilion out of the building's energy model", () => {
    const boundaries = extractModelAnalyticalBoundaries(model);
    const sources = JSON.stringify(boundaries);
    expect(sources).not.toContain("a501-");
  });

  it("withholds ratings on the printed note if a layer is missing", () => {
    const elements = { ...model.elements };
    delete elements[projectMaterialRecordId("project.xps_ci")];
    const note = showcaseProjectMaterialsSheet({ ...model, elements }).find((c) => c.type === "create_text_note");
    if (note?.type !== "create_text_note") throw new Error("missing A-501 note");
    const line = note.paragraphs.find((p) => p.runs[0]?.text.includes("(project.stucco_cmu_ci)"))?.runs[0]?.text;
    expect(line).toContain("R and U unknown (missing conductivity: project.xps_ci)");
    expect(line).not.toContain("insulation R-");
  });

  it("prints the note and the realistic 3D view on A-501, inside the drawing area, with R and U from the records", () => {
    expect(model.elements[sheetId]).toMatchObject({ kind: "sheet", number: "A-501" });
    const viewports = Object.values(model.elements).filter((e) => e.kind === "viewport" && e.sheetId === sheetId).map((e) => e.id);
    expect(viewports.sort()).toEqual(["vp-a501-project-materials-3d", "vp-a501-project-materials-plan"]);
    expect(storedViewportOverhangs(model, viewports)).toEqual([]);
    expect(sheetProof(model, sheetId).findings).toEqual([]);
    expect(model.elements["view-a501-project-materials-3d"]).toMatchObject({ kind: "view", viewType: "three_d", props: { projection: "perspective", visualStyle: "realistic" } });
    const wall = projectLayerSets(model).find((s) => s.id === "project.stucco_cmu_ci")!;
    const t = assemblyThermalSummary(wall, { elements: model.elements });
    expect(t.rImperial).toBeCloseTo(10.5, 1);
    if (t.rImperial === null || t.uValueImperial === null) throw new Error("incomplete Showcase wall");
    const note = model.elements["note-a501-project-materials"] as unknown as { note: { paragraphs: { runs: { text: string }[] }[] } };
    const lines = note.note.paragraphs.map((p) => p.runs.map((r) => r.text).join(""));
    expect(lines).toContain(`White stucco, 1.5 in. XPS ci, 8 in. CMU (project.stucco_cmu_ci): R-${t.rImperial.toFixed(1)} overall, U-${t.uValueImperial.toFixed(3)}, insulation R-7.5, surface SR 0.78 / TE 0.90, 271 mm.`);
    expect(lines.some((l) => l.includes("no code value is built in"))).toBe(true);
    const svg = sceneToSvg(buildSheetSceneFor(model, sheetId, { projectName: "Showcase" }));
    expect(svg).toContain('data-note-id="note-a501-project-materials"');
    expect(svg).toContain(">A-501</text>");
  });
});
