/**
 * @jest-environment node
 *
 * A script takes a rooftop unit from its published capacity to its airside
 * schematic: the states drawn on the sheet are the ones the selection solved,
 * read back from the design load kept on the unit.
 */
import { join } from "node:path";
import { buildSheetSceneFor, elementsOfKind, sceneToSvg, sheetProof, type ModelState } from "@permitzip/bim-kernel";
import { installFirstPartyAddOns } from "@permitzip/bim-first-party";
import { KIT_EXAMPLE_SOURCES } from "@permitzip/bim-script";
import { runExample } from "../src/examples";

const REPO_ROOT = join(__dirname, "..", "..", "..");
const SOURCE = KIT_EXAMPLE_SOURCES["rtu-real-performance"] ?? "";

const printed = (model: ModelState, number: string): string => {
  const sheet = elementsOfKind(model.elements, "sheet").find((s) => s.number === number);
  if (!sheet) throw new Error(`no sheet ${number}`);
  expect(sheetProof(model, sheet.id, { projectName: "Example" }).findings).toEqual([]);
  return sceneToSvg(buildSheetSceneFor(model, sheet.id, { projectName: "Example" })).replace(/<[^>]+>/g, " ").replace(/[\u00a0\s]+/g, " ");
};

beforeAll(() => installFirstPartyAddOns());

describe("rtu-real-performance: the unit's airside schematic", () => {
  it("keeps the load on the unit and prints the selection's states", async () => {
    const { model, report } = await runExample(SOURCE, { repoRoot: REPO_ROOT, modelId: "unit-airside-schematic" });
    const unit = elementsOfKind(model.elements, "part").find((p) => p.mark === "RTU-C1");
    expect(unit?.values).toMatchObject({ design_room_db_f: 75, design_room_rh_pct: 50, design_outdoor_air_cfm: 250, design_fan_position: "blow_through", dehumidification_setpoint_rh_pct: 55 });
    const states = report?.find((r) => r.label === "Air states")?.value as readonly { readonly point: string; readonly db: string; readonly wb: string }[];
    expect(states.length).toBeGreaterThanOrEqual(6);
    const text = printed(model, "M-611");
    for (const words of ["OA 250 CFM", "ECON", "DX", "HGR", "EH", "SD", "Needs licensed review"]) expect(text).toContain(words);
    for (const s of states) expect(text).toMatch(new RegExp(`${s.point} [\\d,]+ ${s.db.split(" ")[0]} ${s.wb.split(" ")[0]} `));
  }, 300_000);

  it("refuses to keep a load on something that is not a placed unit", async () => {
    const onType = SOURCE.replace("unit: unit.id,", 'unit: "example.rtu-two-stage-reheat",');
    expect(onType).not.toBe(SOURCE);
    await expect(runExample(onType, { repoRoot: REPO_ROOT, modelId: "unit-airside-schematic-type" })).rejects.toThrow(/saveToUnit needs a placed unit/);
  }, 300_000);
});
