/** @jest-environment node */
import { buildSheetSceneFor, explainPlanVisibility, commandSchema, executeCommand, withUpgradePolicy, type ModelState } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "../src";
import { createShowcaseDemoModel } from "../src/seed";

function notes(model: ModelState): string[] {
  const scene = buildSheetSceneFor(model, "sheet-m101", { projectName: "Showcase" });
  const keys = scene.primitives.filter(p => p.kind === "text" && /^M\d+$/.test(p.text));
  const list = keys.flatMap(p => p.kind === "text" && p.noteId === "keynotes-m101" ? [p.text] : []);
  const markers = keys.flatMap(p => p.kind === "text" && p.noteId !== "keynotes-m101" ? [p.text] : []);
  expect(markers.sort()).toEqual(list);
  const report = explainPlanVisibility(model, "view-mech-l1");
  expect(report?.tags.filter(t => t.itemId.startsWith("ktag-m") && t.drawn).map(t => t.itemId).sort())
    .toEqual(list.map(key => "ktag-" + key.toLowerCase()));
  return list;
}

it("keeps printed M-101 keynotes in step with terminal visibility", () => {
  installFirstPartyAddOns();
  let model = createShowcaseDemoModel();
  const edit = (command: object) => {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, commandSchema.parse(command)));
    if (!result.ok) throw new Error(result.error.message);
    model = result.model;
  };
  const set = (props: object) => {
    edit({ type: "set_view_properties", viewId: "view-mech-l1", props });
    return notes(model);
  };
  expect(notes(model)).toEqual(["M1", "M2", "M3"]);
  expect(set({ hiddenElementIds: ["sd-1"] })).toEqual(["M2", "M3"]);
  expect(set({ hiddenCategories: ["air_terminal"] })).toEqual([]);
  expect(set({ hiddenCategories: [], hiddenElementIds: [] })).toEqual(["M1", "M2", "M3"]);
  edit({
    type: "create_view_template",
    viewTemplateId: "no-terminals",
    name: "Hide terminals",
    viewTypes: ["floor_plan"],
    locks: ["category_overrides"],
    props: { hiddenCategories: ["air_terminal"] },
  });
  expect(set({ viewTemplateId: "no-terminals" })).toEqual([]);
});
