/**
 * @jest-environment node
 *
 * Sheet A-1090: a line-of-sight study of the Showcase's rooftop equipment
 * from the street south of the main building. From the near sidewalk the
 * 3'-0" parapet hides RTU-1; from across the street its top shows. The sheet
 * is computed from the model by the kernel's sightline test, so it reads the
 * same as `sightlines.study` would from a script.
 */
import { buildSheetSceneFor, commandSchema, executeCommand, sceneToSvg, sheetProof, sightlineVisibility, SIGHTLINE_EYE_HEIGHT_MM, storedViewportOverhangs } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed/showcase";

const FT = 304.8;

describe("Showcase A-1090: line-of-sight study", () => {
  const model = createShowcaseDemoModel();
  const sheetId = "sheet-a1090-sightlines";

  it("hides RTU-1 behind the parapet from the sidewalk and shows its top from across the street", () => {
    const from = (feet: number) => sightlineVisibility(model, { eye: { x: 14_210, y: -feet * FT, z: SIGHTLINE_EYE_HEIGHT_MM }, groundMm: 0, targets: ["rtu-1"] }).targets[0]!;
    const near = from(30);
    expect(near.verdict).toBe("hidden");
    expect(near.critical.occluderLabel).toBe("Wall");
    expect(near.critical.clearanceMm!).toBeCloseTo(246.9, 1);
    const far = from(150);
    expect(far.verdict).toBe("partly_visible");
    expect(far.critical.clearanceMm!).toBeLessThan(0);
  });

  it("prints both sections, both eye-level views and the verdict table on A-1090, all inside the drawing area", () => {
    expect(model.elements[sheetId]).toMatchObject({ kind: "sheet", number: "A-1090" });
    const viewports = Object.values(model.elements).filter((e) => e.kind === "viewport" && e.sheetId === sheetId).map((e) => e.id).sort();
    expect(viewports).toEqual(["vp-a1090-table", "vp-a1090-vp1-eye", "vp-a1090-vp1-section", "vp-a1090-vp2-eye", "vp-a1090-vp2-section"]);
    expect(storedViewportOverhangs(model, viewports)).toEqual([]);
    expect(sheetProof(model, sheetId).findings).toEqual([]);
    expect(model.elements["view-a1090-vp1-eye"]).toMatchObject({ kind: "view", viewType: "three_d", props: { projection: "perspective" } });
    const rows = (model.elements["view-a1090-sightline-table"] as { props?: { scheduleV2?: { source?: { rows?: Array<Record<string, string>> } } } }).props?.scheduleV2?.source?.rows ?? [];
    expect(rows.find((r) => r.viewpoint === "VP-1 Sidewalk" && r.target === "RTU-1")).toMatchObject({ verdict: "HIDDEN", screen: { kind: "length", mm: 4572, prefix: "Wall, " } });
    expect(rows.find((r) => r.viewpoint === "VP-2 Across street" && r.target === "RTU-1")).toMatchObject({ verdict: "PARTLY VISIBLE" });
    const svg = sceneToSvg(buildSheetSceneFor(model, sheetId, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    // Every section note prints: none falls outside its crop.
    const notes = Object.values(model.elements).filter((e) => e.kind === "drawing_item" && e.shape === "text" && /^view-a1090-vp\d-section$/.test(e.ownerId)).map((e) => e.id);
    expect(notes).toHaveLength(6);
    for (const id of notes) expect(svg).toContain(`data-note-id="${id}"`);
  });

  it("switches the table and all six section captions together without regenerating the study", () => {
    const changed = executeCommand(model, commandSchema.parse({ type: "set_model_unit_system", expected: "imperial", unitSystem: "metric" }));
    if (!changed.ok) throw new Error(changed.error.message);
    expect(sheetProof(changed.model, sheetId).findings).toEqual([]);
    const svg = sceneToSvg(buildSheetSceneFor(changed.model, sheetId, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(svg).toContain("Wall, 4 572 mm");
    expect(svg).toContain("screened 247 mm");
    expect(svg).toContain("exposed 552 mm");
    expect(svg).toContain("EYE 1 676 mm ABOVE GRADE");
    expect(svg).toContain("TOP OF WALL 4 572 mm ABOVE GRADE");
    expect(svg).toContain("TOP 552 mm ABOVE THE SIGHTLINE");
    expect(svg).not.toContain("15'-0");
  });
});
