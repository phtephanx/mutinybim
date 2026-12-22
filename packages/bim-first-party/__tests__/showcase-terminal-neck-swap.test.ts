/**
 * @jest-environment node
 *
 * M-402 (#1327): a kitchen exhaust grille swapped for the next neck size up,
 * with its branch resized in the same edit (`resize_stretch` with
 * `retypeEnd`), beside a control grille resized the old way, which keeps its
 * type behind a transition.
 */
import { openScheduleWithFallback } from "@permitzip/bim-kernel/schedules";
import { RISER_CAP_SYSTEM } from "../src/seed/showcase-duct-riser-cap";
import { AIRFLOW_GRILLES, AIRFLOW_SCHEDULE_VIEW } from "../src/seed/showcase-air-terminal-airflow";
import { buildSheetSceneFor, executeCommand, sceneToSvg, scheduleV2Paper, sheetProof, validateModel, type BimElement, type RunFitting, type RunSegment } from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";
import {
  NECK_SWAP_BRANCHES,
  NECK_SWAP_GRILLES,
  NECK_SWAP_LARGE_TYPE,
  NECK_SWAP_SCHEDULE_VIEW,
  NECK_SWAP_SHEET,
  NECK_SWAP_SMALL_TYPE,
  NECK_SWAP_SYSTEM,
} from "../src/seed/showcase-terminal-neck-swap";

const IN = 25.4;

describe("Showcase M-402 terminal neck size swap (#1327)", () => {
  const model = createShowcaseDemoModel("showcase-terminal-neck-swap");
  const onSystem = Object.values(model.elements).filter((e): e is RunSegment | RunFitting => (e.kind === "run_segment" || e.kind === "run_fitting") && e.systemId === NECK_SWAP_SYSTEM);
  const transitionsBeside = (partId: string) =>
    onSystem.filter((e): e is RunFitting => e.kind === "run_fitting" && e.fittingType === "transition" && e.ports.some((p) => p.link?.elementId === partId));

  it("keeps a flanged exhaust outlet on both sides of the neck swap", () => {
    for (const id of NECK_SWAP_GRILLES) {
      const grille = model.elements[id];
      const type = grille?.kind === "part" ? model.elements[grille.typeId] : undefined;
      expect(type?.kind === "part_type" && type.definition.connectors).toMatchObject([
        { id: "inlet", systemKind: "exhaust_air", flowDirection: "out", endType: "mechanical.flanged" },
      ]);
    }
  });

  it("swaps EK-2 with its branch: new type, 6x4 branch, no transition", () => {
    const ek2 = model.elements[NECK_SWAP_GRILLES[1]];
    expect(ek2?.kind === "part" && ek2.typeId).toBe(NECK_SWAP_LARGE_TYPE);
    expect(ek2?.kind === "part" && ek2.mark).toBe("EK-2");
    const branch = onSystem.filter((e): e is RunSegment => e.kind === "run_segment" && e.id.startsWith(NECK_SWAP_BRANCHES[1]));
    expect(branch.length).toBeGreaterThan(0);
    for (const s of branch) expect(s.size).toEqual({ shape: "rect", width: 6 * IN, height: 4 * IN });
    expect(transitionsBeside(NECK_SWAP_GRILLES[1])).toEqual([]);
  });

  it("leaves EK-1, resized without retypeEnd, at its old type behind a transition", () => {
    const ek1 = model.elements[NECK_SWAP_GRILLES[0]];
    expect(ek1?.kind === "part" && ek1.typeId).toBe(NECK_SWAP_SMALL_TYPE);
    expect(transitionsBeside(NECK_SWAP_GRILLES[0])).toHaveLength(1);
  });

  it("leaves the demo's runs and grilles with no open issue", () => {
    const ids = new Set<string>([...onSystem.map((e) => e.id), ...NECK_SWAP_GRILLES]);
    expect(validateModel(model).filter((issue) => issue.elementIds.some((id) => ids.has(id)))).toEqual([]);
  });

  it("keeps the standalone detail out of both building schematics", () => {
    for (const id of ["view-diag-air", "view-diag-hvac-system"]) {
      const view = model.elements[id];
      const hidden = view?.kind === "view" ? view.props?.diagram?.hints?.hidden : undefined;
      expect(hidden).toEqual(expect.arrayContaining([NECK_SWAP_SYSTEM, RISER_CAP_SYSTEM]));
    }
    // A hidden system's terminals stay off the HVAC system schematic too (#1313): M-202 prints neither grille.
    const m202 = sceneToSvg(buildSheetSceneFor(model, "sheet-m202", { projectName: "Showcase" }));
    for (const mark of ["EK-1", "EK-2"]) expect(m202).not.toContain(mark);
    for (const mark of ["RTU-1", "CH-1"]) expect(m202).toContain(`>${mark}<`);
    expect(sheetProof(model, "sheet-m202", { projectName: "Showcase" }).counts.viewport_overhang).toBe(0);
  });

  it("keeps M-101, M-401 and M-402 separate when building terminals take the studies' marks", () => {
    const members = (m: typeof model, viewId: string) => {
      const view = m.elements[viewId];
      if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error(`missing schedule ${viewId}`);
      const rows = openScheduleWithFallback(m, view.props.scheduleV2, { viewId: view.id, revision: m.revision }).rows();
      return (rows.rowElementIds?.flat() ?? [...rows.elementIds]).sort();
    };
    const building = ["eg-1", "eg-2", "rg-1", "rg-2", "rg-3", "rg-4", "sd-1", "sd-2", "sd-3", "sd-4", "sd-5", "sd-6", "sd-7", "sd-8", "sd-9"];
    let edited = model;
    for (const [id, mark] of [[NECK_SWAP_GRILLES[0], "STUDY-A"], ["eg-1", "EK-1"], [AIRFLOW_GRILLES[0], "STUDY-B"], ["eg-2", "EG-1"]] as const) {
      const result = executeCommand(edited, { type: "set_parameters", scope: "instance", id, mark });
      if (!result.ok) throw new Error(result.error.message);
      edited = result.model;
    }
    for (const m of [model, edited]) {
      expect(members(m, "view-sched-air")).toEqual(building);
      expect(members(m, AIRFLOW_SCHEDULE_VIEW)).toEqual(AIRFLOW_GRILLES);
      expect(members(m, NECK_SWAP_SCHEDULE_VIEW)).toEqual(NECK_SWAP_GRILLES);
    }
  });

  it("schedules each grille's type and draws M-402 clear of collisions", () => {
    const view = model.elements[NECK_SWAP_SCHEDULE_VIEW] as BimElement & { props?: { scheduleV2?: Parameters<typeof scheduleV2Paper>[1] } };
    const def = view.props?.scheduleV2;
    if (!def) throw new Error("no M-402 schedule");
    const paper = scheduleV2Paper(model, def);
    if (paper.kind !== "list") throw new Error("expected a grille list");
    expect(paper.columnIds).not.toContain("cfm");
    const text = JSON.stringify(paper.table);
    for (const words of ["EK-1", "EK-2", "4x4 inlet, 25 CFM", "6x4 inlet, 50 CFM"]) expect(text).toContain(words);
    expect(text).not.toContain("GRAND TOTAL");
    const svg = sceneToSvg(buildSheetSceneFor(model, NECK_SWAP_SHEET, { projectName: "Showcase" }));
    for (const words of ["TERMINAL NECK SIZE SWAP", "KITCHEN EXHAUST GRILLES", "retypeEnd"]) expect(svg).toContain(words);
    const findings = sheetProof(model, NECK_SWAP_SHEET, { projectName: "Showcase" }).findings;
    expect(findings.filter((f) => f.kind === "collision")).toEqual([]);
  });
});
