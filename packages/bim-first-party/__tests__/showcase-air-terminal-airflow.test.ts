/**
 * @jest-environment node
 *
 * M-401 (#1245): three bath exhaust grilles whose library type has no
 * `airflow` parameter keep their design airflow as `mechanical.airflow`, and
 * their necks carry it up the ERV exhaust run: the run upstream of all three
 * carries 150 CFM, and the sheet's air device schedule reads 50 CFM per grille.
 */
import { buildSheetSceneFor, sceneToSvg, scheduleV2Paper, sheetProof, type BimElement, type RunSegment } from "@permitzip/bim-kernel";
import { controlsIndexOf, isHardwarePoint } from "@permitzip/bim-pack-mechanical";
import { createShowcaseDemoModel } from "../src/seed";
import { AIRFLOW_BATH_CFM, AIRFLOW_GRILLES, AIRFLOW_SCHEDULE_VIEW, AIRFLOW_SHEET, AIRFLOW_SYSTEM } from "../src/seed/showcase-air-terminal-airflow";

describe("Showcase M-401 air terminal design airflow (#1245)", () => {
  const model = createShowcaseDemoModel("showcase-air-terminal-airflow");

  it("keeps each grille's design airflow as mechanical.airflow", () => {
    for (const id of AIRFLOW_GRILLES) {
      const el = model.elements[id] as BimElement & { values?: Record<string, unknown> };
      expect(el?.kind).toBe("part");
      expect(el.values?.["mechanical.airflow"]).toBe(AIRFLOW_BATH_CFM);
    }
  });

  it("carries the three grilles' airflow up the exhaust run", () => {
    const flows = Object.values(model.elements)
      .filter((e): e is RunSegment => e.kind === "run_segment" && e.systemId === AIRFLOW_SYSTEM)
      .map((s) => s.flow);
    expect(Math.max(...flows)).toBe(AIRFLOW_BATH_CFM * AIRFLOW_GRILLES.length);
    // Every branch to a grille carries that grille's airflow.
    expect(flows.filter((f) => f === AIRFLOW_BATH_CFM).length).toBeGreaterThanOrEqual(AIRFLOW_GRILLES.length);
  });

  it("shows 50 CFM per grille in the sheet's air device schedule", () => {
    const view = model.elements[AIRFLOW_SCHEDULE_VIEW] as BimElement & { props?: { scheduleV2?: Parameters<typeof scheduleV2Paper>[1] } };
    const def = view.props?.scheduleV2;
    if (!def) throw new Error("no M-401 schedule");
    const text = JSON.stringify(scheduleV2Paper(model, def));
    for (const mark of ["EG-1", "EG-2", "EG-3"]) expect(text).toContain(mark);
    expect(text).toContain(`"${AIRFLOW_BATH_CFM} CFM"`);
    expect(text).toContain(`"${AIRFLOW_BATH_CFM * AIRFLOW_GRILLES.length} CFM"`);
  });

  it("keeps the standalone exhaust detail out of both building schematics", () => {
    for (const id of ["view-diag-air", "view-diag-hvac-system"]) {
      const view = model.elements[id];
      expect(view?.kind === "view" && view.props?.diagram?.hints?.hidden).toContain(AIRFLOW_SYSTEM);
    }
  });

  it("prints the building systems on M-202 without the standalone M-401 grilles", () => {
    const scene = buildSheetSceneFor(model, "sheet-m202", { projectName: "Showcase" });
    // Diagram labels are nested in the detail views on the printed sheet.
    const svg = sceneToSvg(scene);
    for (const mark of ["RTU-1", "CH-1"]) expect(svg).toContain(`>${mark}<`);
    // Every wired point of the unit and its room sensor is on the schematic.
    const wired = controlsIndexOf(model.elements).points.filter((p) => p.systemId === "rtu-1" && isHardwarePoint(p.point.type) && p.host?.id !== "ef-1");
    expect(wired.length).toBeGreaterThan(10);
    for (const { point } of wired) expect(svg).toContain(`>${point.tag}<`);
    for (const id of AIRFLOW_GRILLES) {
      const grille = model.elements[id];
      if (grille?.kind !== "part" || !grille.mark) throw new Error(`Missing grille mark for ${id}`);
      expect(svg).not.toContain(`>${grille.mark}<`);
    }
    expect(sheetProof(model, "sheet-m202", { projectName: "Showcase" }).counts.viewport_overhang).toBe(0);
  });

  it("draws M-401 with its note, plan and schedule clear of each other", () => {
    const svg = sceneToSvg(buildSheetSceneFor(model, AIRFLOW_SHEET, { projectName: "Showcase" }));
    for (const words of ["AIR TERMINAL DESIGN AIRFLOW", "BATH EXHAUST GRILLES", "EG-2", "150 CFM"]) expect(svg).toContain(words);
    const findings = sheetProof(model, AIRFLOW_SHEET, { projectName: "Showcase" }).findings;
    expect(findings.filter((f) => f.kind === "collision")).toEqual([]);
  });
});
