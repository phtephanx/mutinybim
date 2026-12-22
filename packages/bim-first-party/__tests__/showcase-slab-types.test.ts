/**
 * @jest-environment node
 *
 * Showcase S-524: slab types read from the model. The plan notes, the type
 * key and the legend come from the slabs and their types, so
 * the sheet prints what the data says (feet-inches, per-slab TOSC) and never
 * a reinforcement nobody entered.
 */
import { buildSheetSceneFor, evaluateScheduleV2, executeCommand, fieldProviderRegistry, sceneToSvg, sheetProof, tagLines, type ModelState, type TagSpec } from "@permitzip/bim-kernel";
import { buildRowSet } from "@permitzip/bim-kernel/schedules";
import { withModelStatePacks } from "@permitzip/bim-kernel/packs";
import { slabLegendSchedule } from "@permitzip/bim-pack-structural";
import { createShowcaseDemoModel } from "../src/seed/showcase";
import { SLAB_TYPES_QUANTITY_VIEW, SLAB_TYPES_GROUP, SLAB_TYPES_SHEET, SLAB_TYPES_SLABS, SLAB_TYPES_TAG_STYLE } from "../src/seed/showcase-slab-types";
import { installFirstPartyAddOns } from "../src";

beforeAll(() => installFirstPartyAddOns());

const model: ModelState = createShowcaseDemoModel("showcase-s524");
const tag = (id: string) => withModelStatePacks(model, () => tagLines(model, { elementId: id, template: "auto", leader: false, styleId: SLAB_TYPES_TAG_STYLE } as TagSpec));
const rows = (def: ReturnType<typeof slabLegendSchedule>) =>
  withModelStatePacks(model, () => {
    const set = buildRowSet(model, def, { viewId: "v", revision: model.revision, registry: fieldProviderRegistry() });
    return { set, result: evaluateScheduleV2(set, def) };
  });

describe("Showcase S-524", () => {
  it("notes S1 slabs with the same text but their own elevations", () => {
    const a = tag(SLAB_TYPES_SLABS["SL-A"]);
    const b = tag(SLAB_TYPES_SLABS["SL-B"]);
    expect(a?.[1]).toBe(b?.[1]);
    expect(a?.[1]).toBe('5" CONC SLAB REINF WITH #4 AT 12" OC EW TOP TYPICAL SLAB.');
    expect(a?.[0]).toMatch(/^TOSC EL = \d+'-\d+/);
    expect(a?.[0]).not.toBe(b?.[0]);
  });

  it("shows the key alone on SL-C, and no invented reinforcement on the untyped SL-D", () => {
    expect(tag(SLAB_TYPES_SLABS["SL-C"])).toEqual(["S2"]);
    const d = (tag(SLAB_TYPES_SLABS["SL-D"]) ?? []).join(" ");
    expect(d).not.toMatch(/REINF/);
  });

  it("lists one legend row per type used, and leaves the untyped slab out", () => {
    const scope = { groupId: SLAB_TYPES_GROUP };
    expect(rows(slabLegendSchedule(scope)).result.elementIds.filter((ids) => ids.length > 0)).toHaveLength(2);
  });

  it("opens a grouped takeoff for exactly the four demo slabs, including SL-D", () => {
    const view = model.elements[SLAB_TYPES_QUANTITY_VIEW];
    if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error("Missing live slab schedule");
    const { result, set } = rows(view.props.scheduleV2);
    expect(result.elementIds).toEqual([["s524-d"], ["s524-a", "s524-b"], ["s524-c"], []]);
    expect(result.rows[0]).toContain("NO TYPE");
    expect(set.totals?.get("qto.area")?.value).toBeCloseTo(1120 * 0.3048 ** 2);
    expect(set.totals?.get("qto.volume")?.value).toBeCloseTo(560 * 0.3048 ** 3);
  });

  it("prints notes in metric after switching units", () => {
    const metric = executeCommand(model, { type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" });
    if (!metric.ok) throw new Error(metric.error.message);
    const svg = sceneToSvg(buildSheetSceneFor(metric.model, SLAB_TYPES_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(svg).toContain("127 mm CONC SLAB");
    expect(sheetProof(metric.model, SLAB_TYPES_SHEET, { projectName: "Showcase" }).findings).toEqual([]);
  });

  it("prints the legend and notes on the sheet, with no second quantity table", () => {
    const svg = sceneToSvg(buildSheetSceneFor(model, SLAB_TYPES_SHEET, { projectName: "Showcase" })).replace(/\u00a0/g, " ");
    expect(sheetProof(model, SLAB_TYPES_SHEET, { projectName: "Showcase" }).findings).toEqual([]);
    expect(svg).toContain("SLAB TYPE LEGEND");
    expect(svg).not.toContain("SLAB CONCRETE BY TYPE");
    expect(svg).toContain("ON PREPARED SUBGRADE");
  });
});
