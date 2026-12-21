/** @jest-environment node */
import {
  buildSheetSceneFor,
  commandSchema,
  dimensionLabels,
  dimensionUnitsOf,
  evaluateFormSchedule,
  executeCommand,
  imperialUnitIn,
  scheduleV2Paper,
  sheetProof,
  styleOf,
  type DrawingItem,
  type ModelState,
  type ViewElement,
} from "@permitzip/bim-kernel";
import { createShowcaseDemoModel } from "../src/seed";

/**
 * A model switched to metric prints its civil sheets in metric: schedule
 * templates that pin feet read in metres, saved spot elevations in feet read
 * in metres, contours and plant sizes follow the model. The imperial Showcase
 * keeps its values and now labels C × A as an area.
 */

const metric = (model: ModelState): ModelState => {
  const r = executeCommand(model, commandSchema.parse({ type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" }));
  if (!r.ok) throw new Error(r.error.message);
  return r.model;
};

const table = (model: ModelState, viewId: string) => {
  const view = model.elements[viewId] as ViewElement;
  const def = view.props?.scheduleV2;
  if (!def) throw new Error(`${viewId} is not a v2 schedule`);
  const paper = scheduleV2Paper(model, def);
  if (paper.kind !== "list") throw new Error(`${viewId} prints as a form`);
  return paper.table.evaluated;
};

const generatedLeaks = (model: ModelState, sheetId: string): string[] =>
  sheetProof(model, sheetId, { projectName: "Showcase" })
    .findings.filter((f) => f.kind === "unit_leak" && f.source === "generated")
    .map((f) => f.message);

describe("civil sheets print in the model's units", () => {
  const imperial = createShowcaseDemoModel("metric-civil-units");
  const si = metric(imperial);

  it("the same failing truck station on C-107 follows the project's station units", () => {
    const station = (model: ModelState) => buildSheetSceneFor(model, "sheet-c107", { projectName: "Showcase" })
      .primitives.flatMap(p => p.kind === "text" && p.text.startsWith("STA ") ? [p.text] : []);
    expect(station(imperial)).toContain("STA 0+26.57 ft  /  GRADE EXCEEDED");
    expect(station(si)).toContain("STA 0+008.100 m  /  GRADE EXCEEDED");
  });

  it("a template's pinned feet and inches read in metres and millimetres, headings too", () => {
    const before = table(imperial, "view-sched-civil-util-pipes");
    const after = table(si, "view-sched-civil-util-pipes");
    expect(before.headings).toEqual(expect.arrayContaining(["DIA. (IN)", "LENGTH (FT)", "MIN COVER (FT)"]));
    expect(after.headings).toEqual(expect.arrayContaining(["DIA. (MM)", "LENGTH (M)", "MIN COVER (M)"]));
    const cells = after.rows.flat().join(" | ");
    expect(cells).not.toMatch(/\d ft\b/);
    expect(cells).toMatch(/\d\.\d{2} m\b/);
    // Same row count and order: only how the numbers print changed.
    expect(after.rows.length).toBe(before.rows.length);
  });

  it("labels both contributing areas and converts C × A before rounding on C-302", () => {
    const us = table(imperial, "view-sched-civil-pipe-cap");
    const metric = table(si, "view-sched-civil-pipe-cap");
    expect(us.headings.slice(2, 4)).toEqual(["INC. AC", "TOTAL AC"]);
    expect(metric.headings.slice(2, 4)).toEqual(["INC. HA", "TOTAL HA"]);
    // CI-1 drains 3,800 ft². Apply 95% to the unrounded area: 335.38 m², not 95% of the printed 0.035 ha.
    expect(us.rows.find(([from]) => from === "CI-1")?.slice(2, 7)).toEqual(["0.087 ac", "0.087 ac", "95.00%", "0.083 ac", "0.083 ac"]);
    expect(metric.rows.find(([from]) => from === "CI-1")?.slice(2, 7)).toEqual(["0.035 ha", "0.035 ha", "95.00%", "0.034 ha", "0.034 ha"]);
    // Both tributaries reach SMH-1. Its own incremental area is zero.
    expect(metric.rows.find(([from]) => from === "SMH-1")?.slice(5, 7)).toEqual(["0.000 ha", "0.037 ha"]);
  });

  it("the HEC-22 table keeps its imperial headings on an imperial model and follows a metric one", () => {
    expect(table(imperial, "view-sched-civil-hgl").headings).toEqual(expect.arrayContaining(["D (IN)", "Q (CFS)", "L (FT)", "V (FPS)"]));
    expect(table(imperial, "view-sched-civil-hgl").rows[0]?.[9]).toBe("0.0001 ft/ft");
    expect(table(si, "view-sched-civil-hgl").rows[0]?.[9]).toBe("0.0001 m/m");
    expect(table(si, "view-sched-civil-hgl").headings).toEqual(expect.arrayContaining(["D (MM)", "Q (L/S)", "L (M)", "V (M/S)"]));
  });

  it("a schedule saved with a unit in its heading follows the unit it pins", () => {
    const view = imperial.elements["view-sched-civil-util-pipes"] as ViewElement;
    const def = view.props!.scheduleV2!;
    const saved = { ...def, columns: def.columns.map((c) => (c.id === "civil.utility_length" ? { ...c, heading: "LENGTH (FT)" } : c)) };
    const r = executeCommand(si, commandSchema.parse({ type: "set_view_properties", viewId: view.id, props: { scheduleV2: saved } }));
    if (!r.ok) throw new Error(r.error.message);
    expect(table(r.model, view.id).headings).toContain("LENGTH (M)");
  });

  it("plant sizes print in millimetres of caliper and metres of height", () => {
    const after = table(si, "view-sched-civil-plants").rows.flat().join(" | ");
    expect(after).toMatch(/\d+ mm caliper/);
    expect(after).not.toMatch(/" caliper|' Ht\./);
    expect(table(imperial, "view-sched-civil-plants").rows.flat().join(" | ")).toMatch(/\d(\.\d)?" caliper/);
  });

  it("a spot elevation saved in decimal feet prints metres on a metric model", () => {
    const view = si.elements["view-civil-site"] as ViewElement;
    const spot = si.elements["spot-civil-fg-ne"] as DrawingItem | undefined;
    if (!spot?.dim) throw new Error("spot-civil-fg-ne is missing");
    expect(spot.dim.style?.units).toBe("ft");
    expect(styleOf(spot.dim, "metric").units).toBe("m");
    const [text] = dimensionLabels(si, view, spot);
    expect(text).toMatch(/^FG -?\d+\.\d{3}$/);
    expect(dimensionLabels(imperial, imperial.elements[view.id] as ViewElement, spot)[0]).toMatch(/^FG -?\d+\.\d{2}'$/);
    // The editor offers only the units the model prints.
    expect(dimensionUnitsOf("metric")).toEqual(["mm", "m"]);
    expect(dimensionUnitsOf("imperial")).toEqual(["ft_in", "ft", "in"]);
  });

  it("site statistics and landscape compliance print square metres and hectares", () => {
    for (const viewId of ["view-sched-civil-site-stats", "view-sched-civil-landscape"]) {
      const form = (si.elements[viewId] as ViewElement).props?.formSchedule;
      if (!form) throw new Error(`${viewId} is not a form schedule`);
      const text = JSON.stringify(evaluateFormSchedule(si, form));
      expect(text).toMatch(/\d m²/);
      expect(text).not.toMatch(/\d SF\b|\d LF\b/);
      expect(JSON.stringify(evaluateFormSchedule(imperial, form))).toMatch(/\d SF\b/);
    }
  });

  it("degrees, minutes and seconds are an angle, not a length", () => {
    expect(imperialUnitIn(`L1: N 90°00'00" E  91.44 m`)).toBeNull();
    expect(imperialUnitIn(`N 45°30' E 12'-6"`)).toBe("ft-in");
    expect(imperialUnitIn(`L1: N 90°00'00" E  300.0'`)).toBe("feet");
  });

  it("the civil site, utility and landscape sheets print no imperial units on a metric model", () => {
    for (const sheetId of ["sheet-c100", "sheet-c101", "sheet-c102", "sheet-c103", "sheet-c104", "sheet-c105", "sheet-c106", "sheet-c107", "sheet-c108"]) {
      expect({ sheetId, leaks: generatedLeaks(si, sheetId) }).toEqual({ sheetId, leaks: [] });
    }
  });
});
