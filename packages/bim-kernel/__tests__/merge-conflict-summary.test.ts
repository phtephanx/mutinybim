/**
 * A merge conflict says which element it is on and stays small enough to read.
 *
 * Fails before the fix: a conflict carried only an element id, so a reader
 * had to look the record up to learn it was a level called "Level 2"; and a
 * conflict on a 900-item list printed the list three times (base, ours,
 * theirs) to say that each side had added one item. A short value is still
 * printed whole (control), and a merge that has no conflict reports none.
 */
import {
  MERGE_SUMMARY_DEPENDENTS_SHOWN,
  MERGE_SUMMARY_FIELDS_SHOWN,
  MERGE_SUMMARY_IDS_SHOWN,
  asElementId,
  planBranchMergeInto,
  summarizeMergeConflict,
  summarizeMergeConflicts,
  threeWayMerge,
  type BimElement,
  type ElementAt,
  type ElementId,
  type MergeConflict,
} from "../src/index";

const ids = (...xs: string[]) => xs.map(asElementId);
const level = (id: string, name: string, elevationMm = 0): BimElement =>
  ({ id: asElementId(id), kind: "level", name, elevationMm, version: 1, authoredRev: {} }) as unknown as BimElement;
const view = (id: string, name: string, elementIds: readonly string[], extra: Record<string, unknown> = {}): BimElement =>
  ({ id: asElementId(id), kind: "view", viewType: "plan", name, elementIds, ...extra, version: 1, authoredRev: {} }) as unknown as BimElement;

function reader(records: readonly BimElement[]): ElementAt {
  const byId = new Map(records.map((r) => [r.id, r] as const));
  return (id: ElementId) => byId.get(id) ?? null;
}

const members = Array.from({ length: 900 }, (_, i) => `duct-${String(i).padStart(4, "0")}`);

describe("a conflict names its element", () => {
  test("both sides renamed a level: the conflict carries its record kind and name, and the field", () => {
    const merged = threeWayMerge(
      reader([level("L2", "Level 2")]),
      reader([level("L2", "Second floor")]),
      reader([level("L2", "Upper level")]),
      ids("L2"),
      ids("L2"),
    );
    expect(merged.conflicts).toEqual([
      expect.objectContaining({ elementId: "L2", elementKind: "level", elementName: "Upper level", kind: "both_modified", fields: [{ path: "name", base: "Level 2", ours: "Second floor", theirs: "Upper level" }] }),
    ]);
    // Short values are printed whole, exactly as the conflict holds them.
    expect(summarizeMergeConflict(merged.conflicts[0]!)).toEqual(merged.conflicts[0]);
  });

  test("removed on the receiving side: named from the side that still has it; a branch-to-branch merge names it too", () => {
    const base = [level("L2", "Level 2")];
    const merged = threeWayMerge(reader(base), reader([]), reader([level("L2", "Level 2", 3600)]), ids("L2"), ids("L2"));
    expect(merged.conflicts).toEqual([expect.objectContaining({ elementId: "L2", elementKind: "level", elementName: "Level 2", kind: "deleted_on_main" })]);
    const plan = planBranchMergeInto({ base: reader(base), target: reader([]), source: reader([level("L2", "Level 2", 3600)]), changedOnSource: ids("L2"), changedOnTarget: ids("L2") });
    expect(plan.conflicts).toEqual([expect.objectContaining({ elementId: "L2", elementKind: "level", elementName: "Level 2" })]);
  });

  test("control: disjoint edits merge without a conflict", () => {
    const merged = threeWayMerge(reader([level("L2", "Level 2")]), reader([level("L2", "Second floor")]), reader([level("L2", "Level 2", 3600)]), ids("L2"), ids("L2"));
    expect(merged.conflicts).toEqual([]);
    expect(summarizeMergeConflicts(merged.conflicts)).toEqual([]);
  });
});

describe("a long value is reported as a difference, never in full", () => {
  const merged = threeWayMerge(
    reader([view("v1", "Level 1 ductwork", members)]),
    reader([view("v1", "Level 1 ductwork", [...members.slice(2), "duct-main-a"])]),
    reader([view("v1", "Level 1 ductwork", [...members, "duct-branch-a", "duct-branch-b"])]),
    ids("v1"),
    ids("v1"),
  );
  const conflict = merged.conflicts[0]!;
  const summary = summarizeMergeConflict(conflict);

  test("a 900-item id list: sizes, counts and the first ids on each side", () => {
    expect(conflict.fields).toHaveLength(1);
    expect(summary).toMatchObject({ elementId: "v1", elementKind: "view", elementName: "Level 1 ductwork", kind: "both_modified" });
    expect(summary.fields).toEqual([
      {
        path: "elementIds",
        compact: {
          type: "list",
          baseSize: 900,
          ours: { size: 899, added: 1, removed: 2, changed: 0, addedIds: ["duct-main-a"], removedIds: ["duct-0000", "duct-0001"] },
          theirs: { size: 902, added: 2, removed: 0, changed: 0, addedIds: ["duct-branch-a", "duct-branch-b"] },
        },
      },
    ]);
  });

  test("the summary is a small fraction of the conflict it stands for", () => {
    const full = JSON.stringify(conflict).length;
    const compact = JSON.stringify(summary).length;
    expect(full).toBeGreaterThan(30_000);
    expect(compact).toBeLessThan(1_000);
  });

  test("ids are capped, and a list of records is compared by id", () => {
    const row = (id: string, width: number) => ({ id, width });
    const field = (base: unknown, ours: unknown, theirs: unknown): MergeConflict =>
      ({ elementId: asElementId("s1"), kind: "both_modified", words: "Both changed it.", fields: [{ path: "rows", base, ours, theirs }] });
    const rows = Array.from({ length: 60 }, (_, i) => row(`row-${i}`, 100));
    const ours = rows.map((r, i) => (i < 8 ? row(r.id, 200) : r));
    const theirs = [...rows.slice(10), ...Array.from({ length: 9 }, (_, i) => row(`new-${i}`, 100))];
    const [rowsField] = summarizeMergeConflict(field(rows, ours, theirs)).fields!;
    expect(rowsField!.compact).toMatchObject({
      type: "list",
      baseSize: 60,
      ours: { size: 60, added: 0, removed: 0, changed: 8 },
      theirs: { size: 59, added: 9, removed: 10, changed: 0 },
    });
    expect(rowsField!.compact!.ours.changedIds).toHaveLength(MERGE_SUMMARY_IDS_SHOWN);
    expect(rowsField!.compact!.theirs.addedIds).toEqual(["new-0", "new-1", "new-2", "new-3", "new-4"]);
    expect(rowsField!.compact!.theirs.removedIds).toHaveLength(MERGE_SUMMARY_IDS_SHOWN);
    // Items without ids (points) are counted, never listed; the same items in another order say so.
    const points = Array.from({ length: 40 }, (_, i) => ({ x: i * 1000, y: 0 }));
    const [pointsField] = summarizeMergeConflict(field(points, [...points].reverse(), [...points, { x: 1, y: 1 }])).fields!;
    expect(pointsField!.compact).toEqual({
      type: "list",
      baseSize: 40,
      ours: { size: 40, added: 0, removed: 0, changed: 0, reordered: true },
      theirs: { size: 41, added: 1, removed: 0, changed: 0 },
    });
  });

  test("a long map names its changed keys; a long text gives its length", () => {
    const values = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`param_${i}`, i]));
    const text = "Coordinate the return duct with the beam pocket. ".repeat(12);
    const summary = summarizeMergeConflict({
      elementId: asElementId("p1"),
      words: "Both changed it.",
      fields: [
        { path: "typeValues", base: values, ours: { ...values, param_3: 99 }, theirs: { ...values, extra: 1 } },
        { path: "description", base: "Short.", ours: text, theirs: "Another short one." },
      ],
    });
    expect(summary.fields).toEqual([
      { path: "typeValues", compact: { type: "map", baseSize: 40, ours: { size: 40, added: 0, removed: 0, changed: 1, changedIds: ["param_3"] }, theirs: { size: 41, added: 1, removed: 0, changed: 0, addedIds: ["extra"] } } },
      { path: "description", compact: { type: "text", baseSize: 6, ours: { size: text.length, added: 0, removed: 0, changed: 1 }, theirs: { size: 18, added: 0, removed: 0, changed: 1 } } },
    ]);
  });
});

describe("what a summary never prints, and what it counts", () => {
  test("private notes are named and withheld, at the field and inside a value", () => {
    const summary = summarizeMergeConflict({
      elementId: asElementId("w1"),
      words: "Both changed it.",
      fields: [
        { path: "privateNote", base: null, ours: "Fee is under review.", theirs: "Ask the owner first." },
        { path: "values.privateNotes", base: null, ours: [{ partyId: "a", text: "Ours only." }], theirs: null },
        { path: "finish", base: { color: "white" }, ours: { color: "grey", privateNote: "Client dislikes grey." }, theirs: { color: "blue" } },
      ],
    });
    expect(summary.fields).toEqual([
      { path: "privateNote", withheld: true },
      { path: "values.privateNotes", withheld: true },
      { path: "finish", base: { color: "white" }, ours: { color: "grey" }, theirs: { color: "blue" } },
    ]);
    expect(JSON.stringify(summary)).not.toMatch(/Fee is under review|Ask the owner|Ours only|dislikes/);
  });

  test("long field and dependent lists are cut with their totals; a lock and a duplicate are kept", () => {
    const fields = Array.from({ length: MERGE_SUMMARY_FIELDS_SHOWN + 4 }, (_, i) => ({ path: `values.p${i}`, base: 0, ours: 1, theirs: 2 }));
    const dependentIds = ids(...Array.from({ length: MERGE_SUMMARY_DEPENDENTS_SHOWN + 7 }, (_, i) => `wall-${i}`));
    const summary = summarizeMergeConflict({
      elementId: asElementId("L6"), kind: "deleted_on_branch", words: "Removed while still used.", fields, dependentIds,
      duplicateOfElementId: asElementId("L6-main"), lock: { kind: "element", reason: "Pinned by user" },
    });
    expect(summary.fields).toHaveLength(MERGE_SUMMARY_FIELDS_SHOWN);
    expect(summary.fieldCount).toBe(MERGE_SUMMARY_FIELDS_SHOWN + 4);
    expect(summary.dependentIds).toHaveLength(MERGE_SUMMARY_DEPENDENTS_SHOWN);
    expect(summary.dependentIdCount).toBe(MERGE_SUMMARY_DEPENDENTS_SHOWN + 7);
    expect(summary).toMatchObject({ duplicateOfElementId: "L6-main", lock: { kind: "element", reason: "Pinned by user" } });
  });

  test("control: a conflict with no fields stays as it is", () => {
    const conflict: MergeConflict = { elementId: asElementId("w1"), kind: "connection", words: "Both sides reconnected it." };
    expect(summarizeMergeConflict(conflict)).toEqual(conflict);
  });
});
