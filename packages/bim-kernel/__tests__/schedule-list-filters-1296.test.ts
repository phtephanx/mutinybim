/**
 * @jest-environment node
 *
 * Schedule filters that take a list of values (#1296): `in` keeps a row whose
 * field is any of them, `not_in` a row whose field is none of them. Each value
 * matches as `equals` does, on model rows and on a table's own rows alike.
 */
import {
  SCHEDULES_LIST_FILTERS_FEATURE,
  commandSchema,
  executeCommand,
  withUpgradePolicy,
  type ModelState,
  type Revision,
  type ScheduleDefinitionV2,
  type ScheduleFilter,
} from "../src";
import { twoLevels } from "./a13a-fixtures";
import { openScheduleWithFallback, scheduleV1ToV2 } from "../src/schedules/engine";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";

const model = createDemoModel();
const terminals = scheduleV1ToV2({ category: "air_terminal", title: "Air terminals", columns: [{ field: "mark" }, { field: "cfm" }] });

function marks(filters: readonly ScheduleFilter[], definition: ScheduleDefinitionV2 = terminals): string[] {
  const set = openScheduleWithFallback(model, { ...definition, filters }, { viewId: "v", revision: 0 as Revision }).rows();
  const column = set.values.get(definition.columns[0]?.id ?? "");
  if (column?.type !== "text") throw new Error("The first column should be text");
  return column.values.map(String);
}

/** Saves a schedule with these filters where every peer is of this release, or lacks what `older` names. */
function save(m: ModelState, filters: unknown, older?: string) {
  const parsed = commandSchema.safeParse({ type: "create_view", viewId: "s", name: "Terminals", viewType: "schedule", props: { scheduleV2: { ...terminals, filters } } });
  if (!parsed.success) return { ok: false as const, message: JSON.stringify(parsed.error.issues) };
  const r = withUpgradePolicy((f) => f !== older, () => executeCommand(m, parsed.data));
  return r.ok ? { ok: true as const, model: r.model } : { ok: false as const, message: r.error.message };
}

describe("schedule filters with a list of values", () => {
  const all = marks([]);
  const [first, second] = [...new Set(all)];
  if (!first || !second) throw new Error("The demo model needs two different terminal marks");

  it("in keeps what separate equals filters keep between them; not_in keeps the rest", () => {
    const either = [...marks([{ path: "mark", op: "equals", value: first }]), ...marks([{ path: "mark", op: "equals", value: second }])];
    const kept = marks([{ path: "mark", op: "in", value: [first, second] }]);
    expect(kept.length).toBeGreaterThan(1);
    expect([...kept].sort()).toEqual(either.sort());
    const rest = marks([{ path: "mark", op: "not_in", value: [first, second] }]);
    expect(rest).toEqual(marks([{ path: "mark", op: "not_equals", value: first }, { path: "mark", op: "not_equals", value: second }]));
    expect([...kept, ...rest].sort()).toEqual([...all].sort());
  });

  it("reads each value as equals does: any case, stray spaces, a value nothing has", () => {
    expect(marks([{ path: "mark", op: "in", value: [` ${first.toLowerCase()} `, "no such mark"] }])).toEqual(marks([{ path: "mark", op: "equals", value: first }]));
    expect(marks([{ path: "mark", op: "in", value: ["no such mark"] }])).toEqual([]);
  });

  it("compares a number in the field's own unit", () => {
    const flows = ["100", "150", "200", "250", "300", "400"];
    const one = flows.map((v) => marks([{ path: "cfm", op: "equals", value: v }]).length);
    expect(one.filter((n) => n > 0).length).toBeGreaterThan(0);
    expect(marks([{ path: "cfm", op: "in", value: flows }])).toHaveLength(one.reduce((a, b) => a + b, 0));
    expect(marks([{ path: "cfm", op: "not_in", value: flows }])).toHaveLength(all.length - one.reduce((a, b) => a + b, 0));
  });

  it("filters a table's own rows the same way, and a blank cell passes not_in", () => {
    const table: ScheduleDefinitionV2 = {
      ...terminals,
      source: { kind: "static", columns: [{ key: "tag", label: "Tag" }, { key: "qty", label: "Qty" }], rows: [{ tag: "A", qty: 1 }, { tag: "B", qty: 2 }, { tag: "C", qty: 3 }, { tag: null, qty: null }] },
      columns: [{ id: "tag", kind: "field", path: "tag" }],
      sort: [],
    };
    expect(marks([{ path: "tag", op: "in", value: ["a", "C"] }], table)).toEqual(["A", "C"]);
    expect(marks([{ path: "qty", op: "in", value: ["2.0", "3"] }], table)).toEqual(["B", "C"]);
    expect(marks([{ path: "tag", op: "not_in", value: ["A", "B"] }], table)).toHaveLength(2);
    expect(marks([{ path: "tag", op: "not_equals", value: "A" }, { path: "tag", op: "not_equals", value: "B" }], table)).toHaveLength(2);
  });

  it("keeps commas within one value and distinguishes zero from a blank", () => {
    const table: ScheduleDefinitionV2 = {
      ...terminals,
      source: { kind: "static", columns: [{ key: "tag", label: "Tag" }, { key: "qty", label: "Qty" }], rows: [{ tag: "A, B", qty: 0 }, { tag: "A", qty: null }, { tag: "B", qty: 2 }] },
      columns: [{ id: "tag", kind: "field", path: "tag" }],
      sort: [],
    };
    expect(marks([{ path: "tag", op: "in", value: [" a, b "] }], table)).toEqual(["A, B"]);
    expect(marks([{ path: "qty", op: "in", value: ["0.0"] }], table)).toEqual(["A, B"]);
    expect(marks([{ path: "qty", op: "not_in", value: ["0", "2"] }], table)).toEqual(["A"]);
    expect(() => marks([{ path: "qty", op: "in", value: [" "] }], table)).toThrow("blank value");
    expect(() => marks([{ path: "mark", op: "in", value: Array<string>(101).fill("x") }])).toThrow("100 values");
  });

  it("saves the list on the view, and reads other names for the conditions", () => {
    const r = save(model, [{ path: "mark", op: "one_of", value: [first] }, { path: "mark", op: "not in", value: [second] }]);
    if (!r.ok) throw new Error(r.message);
    const view = r.model.elements.s;
    expect(view?.kind === "view" ? view.props?.scheduleV2?.filters : null).toEqual([{ path: "mark", op: "in", value: [first] }, { path: "mark", op: "not_in", value: [second] }]);
  });

  it.each([
    ["one text for in", { path: "mark", op: "in", value: "A, B" }, "take a list of values"],
    ["no value for in", { path: "mark", op: "in" }, "take a list of values"],
    ["an empty list", { path: "mark", op: "not_in", value: [] }, "need at least one value"],
    ["a blank in the list", { path: "mark", op: "in", value: ["A", " "] }, "can't hold a blank value"],
    ["a list for equals", { path: "mark", op: "equals", value: ["A", "B"] }, "takes one value"],
  ])("refuses %s and says what to write", (_what, filter, words) => {
    const r = save(model, [filter]);
    expect(r.ok ? "" : r.message).toContain(words);
  });

  it("a definition that skips the command's check is refused in the same words when it opens", () => {
    const wrong = (filter: unknown) => () => marks([filter as ScheduleFilter]);
    expect(wrong({ path: "mark", op: "in", value: "A, B" })).toThrow("take a list of values");
    expect(wrong({ path: "mark", op: "equals", value: ["A", "B"] })).toThrow("takes one value");
    const table: ScheduleDefinitionV2 = { ...terminals, source: { kind: "static", columns: [{ key: "tag", label: "Tag" }], rows: [{ tag: "A" }] }, columns: [{ id: "tag", kind: "field", path: "tag" }], sort: [] };
    expect(() => marks([{ path: "tag", op: "not_in", value: "A" } as unknown as ScheduleFilter], table)).toThrow("take a list of values");
  });

  it("refuses to copy or restore list filters while an older peer is connected", () => {
    const m = twoLevels("schedule-list-undo");
    const older = (feature: string) => feature !== SCHEDULES_LIST_FILTERS_FEATURE;
    const filters = [{ path: "mark", op: "in", value: [first] }];
    m.ok({ type: "create_view", viewId: "s", name: "Terminals", viewType: "schedule", props: { scheduleV2: { ...terminals, filters } } });
    expect(m.refused({ type: "duplicate_view", viewId: "s", newViewId: "other" }, older)).toContain("older version");
    const remove = m.ok({ type: "set_view_properties", viewId: "s", props: { scheduleV2: terminals } }, older);
    expect(m.refused({ type: "undo", revision: remove.revision }, older)).toContain("older version");
    m.ok({ type: "undo", revision: remove.revision });
  });

  it("isn't stored where an older version would have to read it; one value still is", () => {
    const list = save(model, [{ path: "mark", op: "in", value: [first] }], SCHEDULES_LIST_FILTERS_FEATURE);
    expect(list.ok ? "" : list.message).toContain("Schedule filters with several values can't be saved yet");
    expect(save(model, [{ path: "mark", op: "equals", value: first }], SCHEDULES_LIST_FILTERS_FEATURE).ok).toBe(true);
  });
});
