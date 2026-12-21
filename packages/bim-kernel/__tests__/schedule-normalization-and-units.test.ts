/** @jest-environment node */
import {
  DEFAULT_SETTINGS,
  asElementId,
  commandSchema,
  normalizeScheduleDefinitionV2,
  type ModelState,
  type PartTypeElement,
} from "../src";
import { openScheduleWithFallback } from "../src/schedules/engine";

describe("scheduleV2 normalization & parameter-unit guard", () => {
  it("accepts every class in a 100-class source and rejects the 101st without truncation", () => {
    const request = (classes: string[]) => ({
      type: "create_view", viewId: "view-sched-classes", name: "Inventory", viewType: "schedule",
      props: {
        scheduleV2: {
          name: "Inventory",
          source: { kind: "classes", classes, includeSubclasses: true },
          columns: [{ id: "mark", kind: "field", path: "mark" }],
          filters: [], sort: [], groups: [], grandTotals: false, itemize: true,
          presentation: { kind: "list" }, display: { textSizeMm: 2.38, emptyText: "NONE" },
        },
      },
    });
    const classes = Array.from({ length: 100 }, (_, i) => `sample.class_${i}`);
    const parsed = commandSchema.parse(request(classes));
    expect(parsed).toMatchObject({ props: { scheduleV2: { source: { classes } } } });
    const overflow = commandSchema.safeParse(request([...classes, "sample.extra"]));
    expect(overflow.success).toBe(false);
    if (!overflow.success) {
      expect(overflow.error.issues[0]).toMatchObject({ code: "too_big", path: ["props", "scheduleV2", "source", "classes"] });
    }
  });

  it("normalizes filter op aliases, group boolean defaults, group direction -> sort, and aggregate count without relationship", () => {
    const parsed = commandSchema.parse({
      type: "create_view",
      viewId: "view-sched-norm",
      name: "Normalized Equipment",
      viewType: "schedule",
      props: {
        scheduleV2: {
          name: "NORMALIZED EQUIPMENT",
          source: { kind: "classes", classes: ["mep.equipment"], includeSubclasses: true },
          columns: [
            { field: "mark", header: "MARK" },
            { id: "qty", kind: "aggregate", fn: "count", heading: "QTY" },
          ],
          filters: [
            { field: "mark", op: "exists" },
            { path: "type_mark", op: "eq", value: "RTU" },
            { path: "vendor.manufacturer", op: "!=", value: "Unknown" },
          ],
          sort: [],
          groups: [{ field: "type_mark", direction: "desc" }],
          grandTotals: false,
          itemize: false,
          presentation: { kind: "list" },
          display: { textSizeMm: 2.38, emptyText: "NONE" },
        },
      },
    });
    expect(parsed.type).toBe("create_view");
    if (parsed.type !== "create_view") return;
    const def = parsed.props?.scheduleV2;
    expect(def).toBeDefined();
    expect(def!.columns[1]).toEqual({ id: "qty", kind: "field", path: "count", heading: "QTY" });
    expect(def!.filters).toEqual([
      { path: "mark", op: "present" },
      { path: "type_mark", op: "equals", value: "RTU" },
      { path: "vendor.manufacturer", op: "not_equals", value: "Unknown" },
    ]);
    expect(def!.groups).toEqual([{ path: "type_mark", header: true, footer: false, totals: false }]);
    expect(def!.sort).toEqual([{ path: "type_mark", direction: "desc" }]);
  });

  it("drops incompatible parameter units from RowSetColumn instead of leaking an invalid (kind, unit) pair", () => {
    const partTypeEl: PartTypeElement = {
      id: asElementId("pt-custom-eq"),
      kind: "part_type",
      version: 1,
      authoredRev: {},
      definition: {
        familyName: "Custom Unit",
        typeName: "CU-1",
        category: "mechanical_equipment",
        typeParams: [
          { name: "rated_len", label: "Rated Length", kind: "length", unit: "W" as unknown as "ft" },
        ],
        typeValues: { rated_len: 500 },
        instanceParams: [],
        connectors: [],
        geometry: [{ kind: "box", center: [0, 0, 300], size: [600, 600, 600] }],
        symbol: [],
        tagFields: ["mark"],
        source: { kind: "builtin", libraryVersion: "1.0.0" },
      },
    };
    const model: ModelState = {
      modelId: "m-unit-guard",
      revision: 1 as ModelState["revision"],
      settings: DEFAULT_SETTINGS,
      elements: { [partTypeEl.id]: partTypeEl },
      connections: [],
    };

    const def = normalizeScheduleDefinitionV2({
      name: "CUSTOM UNIT SCHEDULE",
      source: { kind: "classes", classes: ["mep.equipment"], includeSubclasses: true },
      columns: [
        { id: "mark", kind: "field", path: "mark" },
        { id: "rated_len", kind: "parameter", path: "rated_len" },
      ],
      filters: [],
      sort: [],
      groups: [],
      grandTotals: false,
      itemize: true,
      presentation: { kind: "list" },
      display: { textSizeMm: 2.38, emptyText: "NONE" },
    }) as Parameters<typeof openScheduleWithFallback>[1];

    const session = openScheduleWithFallback(model, def, { viewId: "v-1", revision: model.revision });
    const flowCol = session.rows().columns.find((c) => c.id === "rated_len");
    expect(flowCol).toBeDefined();
    expect(flowCol?.unit).not.toBe("W");
  });
});
