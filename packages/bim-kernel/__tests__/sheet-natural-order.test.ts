import { DEFAULT_SETTINGS, executeCommand, setOrder, sheetsByNumber, compareSheetNumbers, compareSheetReportOrder, documentIndex, withUpgradePolicy, type Command, type ModelState, asRevision } from "../src";

const numbers = (sheets: readonly { readonly number: string }[]): string[] => sheets.map((s) => s.number);
const sorted = (list: string[]): string[] => numbers(sheetsByNumber(list.map((number, i) => ({ number, id: `s${i}` }))));

function run(model: ModelState, cmd: Command): ModelState {
  const res = withUpgradePolicy(() => true, () => executeCommand(model, cmd));
  if (!res.ok) throw new Error(res.error.message);
  return res.model;
}
const empty: ModelState = { modelId: "m", revision: asRevision(0), elements: {}, connections: [], settings: DEFAULT_SETTINGS };

describe("natural sheet-number order", () => {
  test("the order the owner expects, whatever the creation order", () => {
    const want = ["S-001", "S-100", "S-101", "S-102", "S-103", "S-104", "S-106", "S-107", "S-201"];
    expect(sorted(["S-107", "S-201", "S-001", "S-100", "S-101", "S-106", "S-102", "S-104", "S-103"])).toEqual(want);
    expect(sorted([...want].reverse())).toEqual(want);
  });

  test("numbers compare as numbers: S-9 before S-10, and leading zeros stay as typed", () => {
    expect(sorted(["S-10", "S-9", "S-2", "S-100"])).toEqual(["S-2", "S-9", "S-10", "S-100"]);
    expect(sorted(["S-010", "S-002", "S-100"])).toEqual(["S-002", "S-010", "S-100"]);
  });

  test("a suffix sorts right after its base number", () => {
    expect(sorted(["S-102", "S-101B", "S-101", "S-101A"])).toEqual(["S-101", "S-101A", "S-101B", "S-102"]);
  });

  test("disciplines follow drawing-set order and unknown prefixes go last", () => {
    expect(sorted(["M-101", "A-001", "S-201", "G-001", "Z9-1", "S-001"])).toEqual(["G-001", "S-001", "S-201", "A-001", "M-101", "Z9-1"]);
  });

  test("registered secondary prefixes stay with their discipline and unregistered prefixes stay last", () => {
    expect(sorted(["M-1", "AD-1", "A-2", "AAA-1", "S-2"])).toEqual(["S-2", "A-2", "AD-1", "M-1", "AAA-1"]);
  });

  test("equal, duplicate, missing and odd numbers give one stable answer", () => {
    expect(sorted(["S-1", "S-001"])).toEqual(sorted(["S-001", "S-1"]));
    expect(sorted(["", "S-1", "A-1"])).toEqual(["S-1", "A-1", ""]);
    expect(sorted(["Title", "S-1"])).toEqual(["S-1", "Title"]);
  });

  test("duplicates fall back to id so two runs never differ", () => {
    const a = [{ number: "S-1", id: "b" }, { number: "S-1", id: "a" }];
    expect(sheetsByNumber(a).map((s) => s.id)).toEqual(["a", "b"]);
    expect(sheetsByNumber([...a].reverse()).map((s) => s.id)).toEqual(["a", "b"]);
    expect(compareSheetNumbers({ number: "S-1", id: "a" }, { number: "S-1", id: "a" })).toBe(0);
  });

  test("does not mutate its input or rewrite stored numbers", () => {
    const input = [{ number: "S-10" }, { number: "S-9" }];
    const out = sheetsByNumber(input);
    expect(numbers(input)).toEqual(["S-10", "S-9"]);
    expect(out[0]).toBe(input[1]);
  });

  test("setOrder (print and issue) and the browser share one answer", () => {
    const list = ["S-201", "A-001", "S-001", "S-101A", "S-101"].map((number, i) => ({ number, id: `s${i}` }));
    expect(numbers(setOrder(list))).toEqual(numbers(sheetsByNumber(list)));
  });

  test("reports honor all explicit ranks, then use binding order for ties and unranked rows", () => {
    const rows = [
      { number: "A-1", sortOrder: null },
      { number: "S-10", sortOrder: 10000, sheetId: "z" },
      { number: "S-1", sortOrder: null },
      { number: "S-10", sortOrder: 10000, sheetId: "a" },
      { number: "S-9", sortOrder: 10000 },
      { number: "M-5", sortOrder: 0 },
    ];
    const report = [...rows].sort(compareSheetReportOrder);
    expect(numbers(report)).toEqual(["M-5", "S-9", "S-10", "S-10", "S-1", "A-1"]);
    expect(report.map((s) => s.sheetId).filter(Boolean)).toEqual(["a", "z"]);
    expect(numbers(setOrder(rows))).toEqual(["S-1", "S-9", "S-10", "S-10", "A-1", "M-5"]);
  });

  test("sheets re-sort after create, rename and delete; sortOrder is stored but does not reorder", () => {
    let m = empty;
    m = run(m, { type: "create_level", levelId: "l1", name: "L1", elevationMm: 0 });
    for (const [id, number] of [["a", "S-107"], ["b", "S-201"], ["c", "S-100"]] as const) m = run(m, { type: "create_sheet", sheetId: id, number, name: id });
    m = run(m, { type: "create_sheet", sheetId: "d", number: "S-001", name: "late", sortOrder: 500 });
    const order = (): string[] => numbers(sheetsByNumber(documentIndex(m).sheets));
    expect(order()).toEqual(["S-001", "S-100", "S-107", "S-201"]);
    expect(documentIndex(m).sheets.find((sheet) => sheet.id === "d")?.props?.sortOrder).toBe(500);
    m = run(m, { type: "set_sheet_properties", sheetId: "a", number: "S-300" });
    expect(order()).toEqual(["S-001", "S-100", "S-201", "S-300"]);
    m = run(m, { type: "delete_sheet", sheetId: "b" });
    expect(order()).toEqual(["S-001", "S-100", "S-300"]);
  });
});
