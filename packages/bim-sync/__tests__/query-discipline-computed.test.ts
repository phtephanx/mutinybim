/**
 * @jest-environment node
 *
 * bim_query_elements filters by discipline. A service link is stored in the
 * global partition (architecture) and a sheet in the default partition
 * (mechanical), so filtering by partition found no electrical circuits and
 * called every E-sheet mechanical. The discipline is now computed on read:
 * a link reads as its trade, a sheet as the discipline its number names.
 * Stored partitions are unchanged, so existing models need no migration.
 */
import { freezeElements, partitionKey, partitionOf, type BimElement } from "@permitzip/bim-kernel";
import { elementDiscipline, queryElements, sheetNumberDiscipline, summarizeModel } from "../src";
import { referenceDistribution } from "../../bim-kernel/__tests__/fixtures/electrical-building";

function model() {
  const b = referenceDistribution();
  b.ok({ type: "create_sheet", sheetId: "s-e", number: "E-101", name: "Power plan" });
  b.ok({ type: "create_sheet", sheetId: "s-m", number: "M-101", name: "HVAC plan" });
  b.ok({ type: "create_sheet", sheetId: "s-fp", number: "FP-201", name: "Sprinklers" });
  b.ok({ type: "create_sheet", sheetId: "s-x", number: "COVER", name: "Cover" });
  return b.head;
}

describe("discipline computed on read", () => {
  it("names a sheet's discipline from its number", () => {
    expect(["E-101", "E1.01", "M-101", "P-201", "FP-201", "S-001", "A-101", "G-001", "COVER", "101"].map(sheetNumberDiscipline)).toEqual(["electrical", "electrical", "mechanical", "plumbing", "fire_protection", "structure", "architecture", "general", null, null]);
  });

  it("stored partitions stay as they were (no rewrite)", () => {
    const m = model();
    const link = m.elements["f-h1"] as BimElement;
    expect(partitionOf(link).discipline).toBe("architecture");
    expect(elementDiscipline(link)).toBe("electrical");
    const sheet = m.elements["s-e"] as BimElement;
    expect(elementDiscipline(sheet)).toBe("electrical");
  });

  it("query discipline: electrical finds the feeders, and E-sheets only", () => {
    const m = model();
    const links = queryElements(m, { kinds: ["service_link"], discipline: "electrical" });
    expect(links.rows.map((r) => r.id).sort()).toEqual(["f-h1", "f-l1", "f-t1"]);
    expect(queryElements(m, { kinds: ["service_link"], discipline: "architecture" }).total).toBe(0);
    expect(queryElements(m, { kinds: ["sheet"], discipline: "electrical" }).rows.map((r) => r.id)).toEqual(["s-e"]);
    // COVER names no discipline, so it keeps its stored one.
    const mech = queryElements(m, { kinds: ["sheet"], discipline: "mechanical" }).rows.map((r) => r.id);
    expect(mech).toContain("s-m");
    expect(mech).not.toContain("s-e");
    expect(elementDiscipline(m.elements["s-x"] as BimElement)).toBe(partitionOf(m.elements["s-x"] as BimElement).discipline);
    expect(queryElements(m, { kinds: ["sheet"], discipline: "fire_protection" }).rows.map((r) => r.id)).toEqual(["s-fp"]);
  });

  it("honors model order, scope, unique totals and limits when reading specific ids", () => {
    const head = model();
    const m = { ...head, elements: freezeElements(head.elements) };
    const ids = ["s-fp", "missing", "s-m", "s-e", "s-m", "constructor"];
    expect(queryElements(m, { ids, limit: 1 })).toMatchObject({ total: 3, rows: [{ id: "s-e" }] });
    expect(queryElements(m, { ids, discipline: "mechanical" })).toMatchObject({ total: 1, rows: [{ id: "s-m" }] });
    expect(queryElements(m, { ids: [] })).toMatchObject({ total: 0, rows: [] });
  });

  it("uses the same electrical areas for filters, rows and summary counts", () => {
    const m = model();
    const rows = queryElements(m, { discipline: "electrical" }).rows;
    const summary = summarizeModel(m);
    const areas = summary.areas.filter(area => area.discipline === "electrical");
    expect(rows.some(row => row.id === "s-e")).toBe(true);
    expect(rows.some(row => row.id === "f-h1")).toBe(true);
    for (const row of rows) expect(areas.map(area => partitionKey(area))).toContain(row.area);
    expect(areas.reduce((n, area) => n + area.elements, 0)).toBe(rows.length);
  });

  it("a discipline the sheet was given wins over its number", () => {
    const b = referenceDistribution();
    b.ok({ type: "create_sheet", sheetId: "s-g", number: "E-900", name: "Coordination", discipline: "general" });
    expect(elementDiscipline(b.head.elements["s-g"] as BimElement)).toBe("general");
  });
});
