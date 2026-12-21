/** @jest-environment node */
import { buildSheetSceneFor, executeCommand, frameForViewport, modelToPaper, sceneToSvg, sizeLabel, storedViewportOverhangs, validateModel } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";

test("Showcase M-216 contains three working direct register connections on an isolated sheet", () => {
  const m = createShowcaseDemoModel();
  expect(m.elements["sheet-m216"]).toMatchObject({ number: "M-216" });
  expect(storedViewportOverhangs(m, ["vp-m216"])).toEqual([]);
  for (const i of [0, 1, 2]) {
    const partId = "m216-register-" + i;
    expect(m.elements[partId]).toMatchObject({ groupId: "group-m216", links: { neck: { elementId: partId + "-tap" } } });
    expect(m.elements["m216-duct-" + i + "-s1"]).toMatchObject({ groupId: "group-m216", branches: [partId + "-tap"], flow: 80 });
  }
  const units = executeCommand(m, { type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
  if (!units.ok) throw new Error(units.error.message);
  const edited = executeCommand(units.model, { type: "set_parameters", id: "m216-register-1", scope: "instance", values: { airflow: 120 } });
  if (!edited.ok) throw new Error(edited.error.message);
  const model = edited.model;
  expect(model.elements["m216-duct-1-s1"]).toMatchObject({ flow: 120 });
  const scene = buildSheetSceneFor(model, "sheet-m216", { projectName: "Showcase" });
  expect(sceneToSvg(scene)).not.toMatch(/80\s+CFM/);
  const vp = model.elements["vp-m216"];
  const view = model.elements["view-m216"];
  if (vp?.kind !== "viewport" || view?.kind !== "view") throw new Error("Missing register viewport");
  const frame = frameForViewport(model, vp, view);
  for (const i of [0, 1, 2]) {
    const duct = model.elements["m216-duct-" + i + "-s1"];
    if (duct?.kind !== "run_segment") throw new Error("Missing register duct");
    const label = scene.primitives.find(p => p.kind === "text" && p.text === sizeLabel(duct.size, "metric"));
    if (label?.kind !== "text") throw new Error("Missing duct size");
    // The face symbols sit above each run. Label the clear side below it.
    expect(label.at.y).toBeGreaterThan(modelToPaper(frame, duct.start).y);
  }
  expect(validateModel(m).filter(issue => issue.elementIds.some(id => id.startsWith("m216-")))).toEqual([]);
});
