/**
 * @jest-environment node
 *
 * #1275 on Showcase sheet M-205: unit 1B (a supply trunk off a shared main, a
 * tapped branch, two diffusers and a bulkhead soffit) on Level 1, copied to
 * Level 2 as unit 2B by one `copy_to_levels`. M-205 shows both plans.
 */
import { createShowcaseDemoModel } from "@permitzip/bim-first-party/seed";
import { openScheduleWithFallback } from "@permitzip/bim-kernel/schedules";
import { buildSheetSceneFor, DEFAULT_GROUP_ID, executeCommand, sceneToSvg, scheduleV2Paper, validateModel, type BimElement, type Ceiling, type PartInstance, type RunFitting, type RunSegment } from "@permitzip/bim-kernel";
import { TYPICAL_FLOOR_MAIN, TYPICAL_FLOOR_SHEET, TYPICAL_FLOOR_VIEWPORTS, TYPICAL_FLOOR_VIEWS } from "../src/seed/showcase-typical-floors";

const FT = 304.8;

describe("Showcase M-205: copy a unit to a typical floor (#1275)", () => {
  const m = createShowcaseDemoModel();
  const get = <T extends BimElement>(id: string): T => {
    const el = m.elements[id];
    if (!el) throw new Error(`missing ${id}`);
    return el as T;
  };
  const unit = (token: string) => Object.keys(m.elements).filter((id) => new RegExp(`^m205-(sa|sd|soffit)-${token}-`).test(id)).sort();

  it("unit 2B on Level 2 is unit 1B, element for element, with the level token swapped", () => {
    const l1 = unit("1b");
    expect(l1).toHaveLength(13);
    expect(unit("2b")).toEqual(l1.map((id) => id.replace("-1b-", "-2b-")).sort());
    for (const id of unit("2b")) expect((m.elements[id] as { levelId?: string }).levelId).toBe("L2");
  });

  it("shows both floors' terminals on M-205 and leaves them off the building schematic", () => {
    const print = (id: string) => sceneToSvg(buildSheetSceneFor(m, id, { projectName: "Showcase" }));
    const building = print("sheet-m202");
    const detail = print(TYPICAL_FLOOR_SHEET);
    expect(building).toContain(">RTU-1<");
    for (const mark of ["1B-SD-1", "1B-SD-2", "2B-SD-1", "2B-SD-2"]) {
      expect(detail).toContain(mark);
      expect(building).not.toContain(mark);
    }
  });

  it("counts only building air devices on M-101, even when a project uses the same type and mark as a study", () => {
    const view = m.elements["view-sched-air"];
    if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error("missing M-101 air device schedule");
    const def = view.props.scheduleV2;
    const members = (model: typeof m) => {
      const rows = openScheduleWithFallback(model, def, { viewId: view.id, revision: model.revision }).rows();
      return rows.rowElementIds?.flat().sort();
    };
    const building = ["eg-1", "eg-2", "rg-1", "rg-2", "rg-3", "rg-4", "sd-1", "sd-2", "sd-3", "sd-4", "sd-5", "sd-6", "sd-7", "sd-8", "sd-9"];
    expect(members(m)).toEqual(building);
    const paper = scheduleV2Paper(m, def);
    if (paper.kind !== "list") throw new Error("expected an air device list");
    expect(paper.table.evaluated.rows.map((row) => [row[0], row[3]])).toEqual([
      ["EG-1", "2 ea"], ["RG-1", "1 ea"], ["RG-2", "1 ea"], ["RG-3", "2 ea"], ["SD-1", "5 ea"], ["SD-2", "3 ea"], ["SD-3", "1 ea"], ["GRAND TOTAL", "15 ea"],
    ]);

    // Only membership changes. These devices keep their original marks, types and levels.
    const ids = ["m205-sd-2b-1", "m401-eg-1"];
    const moved = executeCommand(m, { type: "assign_elements_to_group", ids, groupId: DEFAULT_GROUP_ID });
    if (!moved.ok) throw new Error(moved.error.message);
    expect(members(moved.model)).toEqual([...building, ...ids].sort());
  });

  it("keeps heights above each floor and renumbers the marks", () => {
    expect(get<PartInstance>("m205-sd-2b-1")).toMatchObject({ levelId: "L2", offsetMm: get<PartInstance>("m205-sd-1b-1").offsetMm, mark: "2B-SD-1" });
    expect(get<RunSegment>("m205-sa-2b-trunk-s1").start.z).toBe(Math.round(10 * FT));
    expect(get<Ceiling>("m205-soffit-2b-1")).toMatchObject({ levelId: "L2", heightMm: Math.round(9 * FT), form: "soffit" });
  });

  it("rewires links and the tap to the copies, and leaves the main's end open on Level 2", () => {
    expect(get<RunFitting>("m205-sa-2b-br-f3").host?.segmentId).toBe("m205-sa-2b-trunk-s1");
    expect(get<RunSegment>("m205-sa-2b-trunk-s1").branches).toEqual(["m205-sa-2b-br-f3"]);
    expect(get<PartInstance>("m205-sd-2b-2").links?.neck?.elementId).toMatch(/^m205-sa-2b-br-/);
    expect(get<RunSegment>("m205-sa-2b-trunk-s1").links.start).toBeUndefined();
    expect(get<RunSegment>(`${TYPICAL_FLOOR_MAIN}-s1`).links.end).toEqual({ elementId: "m205-sa-1b-trunk-s1", port: "start" });
  });

  it("adds no error to the model", () => {
    const ids = new Set([...unit("1b"), ...unit("2b")]);
    expect(validateModel(m).filter((i) => i.elementIds.some((id) => ids.has(id)))).toEqual([]);
  });

  it("M-205 shows the Level 1 plan and the Level 2 plan side by side", () => {
    expect(m.elements[TYPICAL_FLOOR_SHEET]).toMatchObject({ kind: "sheet", number: "M-205" });
    expect(m.elements[TYPICAL_FLOOR_VIEWPORTS.L1]).toMatchObject({ kind: "viewport", sheetId: TYPICAL_FLOOR_SHEET, viewId: TYPICAL_FLOOR_VIEWS.L1 });
    expect(m.elements[TYPICAL_FLOOR_VIEWPORTS.L2]).toMatchObject({ kind: "viewport", sheetId: TYPICAL_FLOOR_SHEET, viewId: TYPICAL_FLOOR_VIEWS.L2 });
    expect((m.elements[TYPICAL_FLOOR_VIEWS.L2] as { props?: { level?: string } }).props?.level).toBe("Level 2");
  });
});
