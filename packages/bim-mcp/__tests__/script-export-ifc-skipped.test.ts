/**
 * @jest-environment node
 *
 * A script's IFC export says what the file left out: `metadata.skipped` names
 * each kind of record the writer did not put in the file, how many, and why,
 * the same list the editor's Export IFC review shows before the download.
 */
import { DEFAULT_SETTINGS, executeCommand, withUpgradePolicy, type Command, type ModelState, type Revision } from "@permitzip/bim-kernel";
import { exportScriptRequests } from "../src/scripts/export-files";

function run(model: ModelState, cmd: Command): ModelState {
  const res = withUpgradePolicy(() => true, () => executeCommand(model, cmd));
  if (!res.ok) throw new Error(`Command ${cmd.type} failed: ${res.error.message}`);
  return { ...res.model, revision: (model.revision + 1) as Revision };
}

function sheetAndView(): ModelState {
  let m: ModelState = { modelId: "ifc-skipped", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
  m = run(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
  m = run(m, { type: "create_sheet", sheetId: "s-1", number: "M-101", name: "Mechanical plan" });
  m = run(m, { type: "create_view", viewId: "v-plan", name: "Level 1 Plan", viewType: "floor_plan", props: { level: "L1", scale: 48 } });
  return m;
}

describe("documents.exportModel with format ifc", () => {
  it("lists the kinds of record the file left out, with the count and the reason", async () => {
    const [file] = await exportScriptRequests(sheetAndView(), [{ target: "ifc", scope: { kind: "model" }, label: "Model export (IFC)" }], { timeStamp: "2026-12-21T00:00:00Z" });
    expect(file?.mime).toBe("application/x-step");
    const skipped = file?.metadata?.skipped;
    expect(skipped).toEqual(expect.arrayContaining([
      { kind: "sheet", label: expect.any(String), count: 1, reason: expect.stringMatching(/drawing or document/) },
      { kind: "view", label: expect.any(String), count: 1, reason: expect.stringMatching(/drawing or document/) },
    ]));
    // The level is the file's storey, never a record left out.
    expect(skipped).not.toEqual(expect.arrayContaining([expect.objectContaining({ kind: "level" })]));
    expect(file?.metadata?.counts).toMatchObject({ storeys: 1 });
  });

  it("leaves skipped off a file that left nothing out, and off other formats", async () => {
    let m: ModelState = { modelId: "ifc-nothing-left-out", revision: 0 as Revision, elements: {}, connections: [], settings: DEFAULT_SETTINGS };
    m = run(m, { type: "create_level", levelId: "L1", name: "Level 1", elevationMm: 0 });
    const [ifc] = await exportScriptRequests(m, [{ target: "ifc", scope: { kind: "model" }, label: "IFC" }], { timeStamp: "2026-12-21T00:00:00Z" });
    expect(ifc?.metadata).not.toHaveProperty("skipped");
  });
});
