/** @jest-environment node */
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { findSheet, listViewsAndSheets } from "../src/views/views";

it("reports the same metric ratio on a view and its placed viewport", () => {
  let model: ModelState = {
    modelId: "metric-views", revision: 0 as Revision, elements: {}, connections: [],
    settings: { ...DEFAULT_SETTINGS, unitSystem: "metric" },
  };
  const commands: Command[] = [
    { type: "create_level", levelId: "level", name: "Level 1", elevationMm: 0 },
    { type: "create_view", viewId: "plan", name: "Plan", viewType: "floor_plan", props: { level: "Level 1", scale: 128 } },
    { type: "create_sheet", sheetId: "sheet", number: "A-101", name: "Floor Plan" },
    { type: "place_viewport", viewportId: "vp", sheetId: "sheet", viewId: "plan", center: { x: 300, y: 250 } },
  ];
  for (const command of commands) {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, command));
    if (!result.ok) throw new Error(result.error.message);
    model = result.model;
  }

  const report = listViewsAndSheets(model);
  expect(report.views[0]?.scale).toBe("1:128");
  expect(report.sheets[0]?.viewports[0]?.scale).toBe("1:128");
});

it("matches the live sheet id before an earlier number, without accepting titles", () => {
  let model: ModelState = { modelId: "sheet-priority", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  for (const [sheetId, number, name] of [["first", "M-101", "Other"], ["M-101", "M-102", "Plan"]] as const) {
    const result = withUpgradePolicy(() => true, () => executeCommand(model, { type: "create_sheet", sheetId, number, name }));
    if (!result.ok) throw new Error(result.error.message);
    model = result.model;
  }
  expect(findSheet(model, " M-101 ")).toBe("M-101");
  expect(findSheet(model, " m-102 ")).toBe("M-101");
  expect(findSheet(model, "Plan")).toBeNull();
});
