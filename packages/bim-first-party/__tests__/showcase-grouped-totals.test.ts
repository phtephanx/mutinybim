/**
 * @jest-environment node
 *
 * Totals on grouped schedule rows, on the Showcase. With itemize off, a column
 * with a total shows the aggregate of the row's own elements (Revit's
 * "Calculate totals" on a non-itemized row), never `<varies>`:
 *
 * - S-301's Steel Column Pieces schedule groups columns by section: QTY counts
 *   the pieces and TOTAL LENGTH sums their lengths on each grouped row, while
 *   HEIGHT (no total) still reads `<varies>` where the pieces differ.
 * - E-202's Lighting Fixture Schedule (rows combined by type, no groups) keeps
 *   each fixture's WATTS and adds TOTAL W, which shows QTY × WATTS per type.
 */
import { buildSheetSceneFor, columnVerticalSpan, commandSchema, executeCommand, sceneToSvg, scheduleV2Paper, type ModelState, type ViewElement } from "@permitzip/bim-kernel";
import { openScheduleWithFallback, SCHEDULE_VARIES_TEXT, type RowSet } from "@permitzip/bim-kernel/schedules";
import { createShowcaseDemoModel } from "../src/seed";

const model = createShowcaseDemoModel("grouped-totals");

function rowsOf(m: ModelState, viewId: string): { view: ViewElement; rows: RowSet } {
  const view = m.elements[viewId] as ViewElement;
  const def = view.props?.scheduleV2;
  if (!def) throw new Error(`${viewId} is not a list schedule`);
  return { view, rows: openScheduleWithFallback(m, def, { viewId, revision: m.revision }).rows() };
}

function quantities(rows: RowSet, column: string): number[] {
  const col = rows.values.get(column);
  if (col?.type !== "quantity") throw new Error(`${column} is not a quantity column`);
  return Array.from(col.values);
}

/** Each column's own length, worked out from its levels and offsets (not from the schedule). */
function pieceLengthM(m: ModelState, id: string): number {
  const el = m.elements[id];
  if (el?.kind !== "column") throw new Error(`${id} is not a column`);
  const level = el.placement?.levelId ? m.elements[el.placement.levelId] : undefined;
  return columnVerticalSpan(m.elements, el, level?.kind === "level" ? level.elevationMm : 0).heightMm / 1000;
}

describe("Showcase: grouped schedule rows show the aggregate of their total columns", () => {
  it("S-301 places the Steel Column Pieces schedule, one row per section with the summed length of its pieces", () => {
    const sheet = model.elements["sheet-s301"];
    expect(sheet?.kind === "sheet" && sheet.viewIds).toContain("view-sched-column-pieces");

    const { rows } = rowsOf(model, "view-sched-column-pieces");
    const sections = rows.values.get("section");
    expect(sections?.type === "text" && sections.values).toEqual(["W8×31", "W10×33"]);
    const members = rows.rowElementIds ?? [];
    expect(members.map((ids) => ids.length)).toEqual([14, 34]);
    expect(quantities(rows, "count")).toEqual([14, 34]);

    // D3-DC reaches the pile cap 457 mm below Level 1. Its neighbour starts at Level 1.
    expect(members[1]).toContain("col-dh-D3-DC");
    expect(pieceLengthM(model, "col-dh-D3-DC") - pieceLengthM(model, "col-dh-D2-DC")).toBeCloseTo(0.457, 6);

    // Each grouped row's TOTAL LENGTH is the sum of its own pieces' lengths, worked out independently.
    const expected = members.map((ids) => ids.reduce((sum, id) => sum + pieceLengthM(model, id), 0));
    quantities(rows, "total_length").forEach((v, i) => expect(v).toBeCloseTo(expected[i] ?? Number.NaN, 6));
    expect(rows.varying?.has("total_length") ?? false).toBe(false);
    // HEIGHT has no total: the pieces differ, so it still reads <varies>.
    expect(rows.varying?.get("height")).toEqual(new Set(rows.rowKeys));
    // The grand total walks the element rows once, so it equals the sum of the grouped rows.
    expect(rows.totals?.get("total_length")?.value).toBeCloseTo((expected[0] ?? 0) + (expected[1] ?? 0), 6);

    const view = model.elements["view-sched-column-pieces"] as ViewElement;
    const paper = scheduleV2Paper(model, view.props!.scheduleV2!);
    if (paper.kind !== "list") throw new Error("expected a list schedule");
    expect(paper.table.evaluated.headings).toEqual(["SECTION", "GRADE", "QTY", "HEIGHT", "TOTAL LENGTH"]);
    expect(paper.table.evaluated.rows).toEqual([
      ["W8×31", "A992", "14 ea", SCHEDULE_VARIES_TEXT, `144'-7 7/8"`],
      ["W10×33", "A992", "34 ea", SCHEDULE_VARIES_TEXT, `408'-2"`],
      ["GRAND TOTAL", "", "48 ea", "", `552'-9 7/8"`],
    ]);

    const svg = sceneToSvg(buildSheetSceneFor(model, "sheet-s301", { projectName: "MutinyBIM Showcase" }));
    expect(svg).toContain("STEEL COLUMN PIECES (BY SECTION)");
    expect(svg).toContain(">408'-2&quot;<");

    const metric = executeCommand(model, commandSchema.parse({ type: "set_model_unit_system", unitSystem: "metric", expected: "imperial" }));
    if (!metric.ok) throw new Error(metric.error.message);
    const metricPaper = scheduleV2Paper(metric.model, view.props!.scheduleV2!);
    if (metricPaper.kind !== "list") throw new Error("expected a list schedule");
    expect(metricPaper.table.evaluated.rows.map((row) => row[4])).toEqual(["44 092 mm", "124 409 mm", "168 501 mm"]);
  });

  it("E-202's fixture schedule keeps each fixture's WATTS and shows QTY × WATTS in TOTAL W", () => {
    const { rows } = rowsOf(model, "view-sched-ltg");
    const count = quantities(rows, "count");
    const each = quantities(rows, "watts");
    const total = quantities(rows, "total_watts");
    expect(rows.rowCount).toBeGreaterThan(3);
    expect(count.some((n) => n > 1)).toBe(true);
    total.forEach((t, i) => {
      if (Number.isNaN(each[i] ?? Number.NaN)) return;
      expect(t).toBeCloseTo((each[i] ?? 0) * (count[i] ?? 0), 6);
    });
    // Lithonia GTL performance data, 2GTL4 40L LP835. Use full input precision before multiplying.
    const view = model.elements["view-sched-ltg"] as ViewElement;
    const paper = scheduleV2Paper(model, view.props!.scheduleV2!);
    if (paper.kind !== "list") throw new Error("expected a list schedule");
    const { headings, rows: printed } = paper.table.evaluated;
    const troffers = printed.find((r) => r[headings.indexOf("TYPE")] === "Lithonia 2GTL4 40L LP835");
    expect(troffers?.[headings.indexOf("QTY")]).toBe("116 ea");
    expect(troffers?.[headings.indexOf("WATTS")]).toBe("29.83 W");
    expect(troffers?.[headings.indexOf("TOTAL W")]).toBe("3,460.28 W");
    expect(rows.totals?.get("total_watts")?.value).toBeCloseTo(total.filter((t) => !Number.isNaN(t)).reduce((a, b) => a + b, 0), 6);
  });
});
