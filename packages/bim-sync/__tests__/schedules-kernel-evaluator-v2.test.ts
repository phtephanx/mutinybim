/**
 * @jest-environment node
 *
 * The authority's evaluator opens a schedule view saved as v2 (the grid's
 * builder and bim_schedule_define write `props.scheduleV2`). Before, it read
 * only `props.schedule`, so a builder-saved schedule reopened as "This view
 * has no schedule yet".
 */
import { builtinRegistryBuilder, commandSchema, executeCommand, type ModelState, type ScheduleDefinitionV2 } from "@permitzip/bim-kernel";
import { scheduleV1ToV2 } from "@permitzip/bim-kernel/schedules";
import { createDemoModel } from "@permitzip/bim-pack-mechanical/seed";
import { kernelScheduleEvaluator } from "../src/schedules/kernel-evaluator";

function run(model: ModelState, command: unknown): ModelState {
  const r = executeCommand(model, commandSchema.parse(command));
  if (!r.ok) throw new Error(r.error.message);
  return r.model;
}

const TERMINALS = { category: "air_terminal" as const, columns: [{ field: "mark" }, { field: "cfm" }] };

describe("kernelScheduleEvaluator on a v2 schedule view", () => {
  it("opens props.scheduleV2 with the v2 definition's own columns", () => {
    const v2: ScheduleDefinitionV2 = { ...scheduleV1ToV2(TERMINALS), name: "Terminals by type", columns: [{ id: "type", kind: "field", path: "type" }, { id: "cfm", kind: "field", path: "cfm" }] };
    const m = run(createDemoModel(), { type: "create_view", viewId: "sched-v2", name: "Terminals (v2)", viewType: "schedule", props: { scheduleV2: v2 } });
    const opened = kernelScheduleEvaluator().open(m, { viewId: "sched-v2" });
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.instance.rows().columns.map((c) => c.id)).toEqual(["type", "cfm"]);
    expect(opened.instance.rows().rowCount).toBeGreaterThan(0);
  });

  it("refreshes open saved and ad hoc tables when only the model units change", () => {
    const definition: ScheduleDefinitionV2 = {
      ...scheduleV1ToV2(TERMINALS), name: "Clearance",
      source: {
        kind: "static", columns: [{ key: "rise", label: "Rise" }],
        rows: [{ rise: { kind: "length", prefix: "Rise ", mm: 304.8, suffix: "", units: "imperial" } }],
      },
      filters: [], groups: [], sort: [], itemize: true,
      columns: [{ id: "rise", kind: "field", path: "rise" }],
    };
    const m = run(createDemoModel(), { type: "create_view", viewId: "rise", name: "Rise", viewType: "schedule", props: { scheduleV2: definition } });
    const metric = run(m, { type: "set_model_unit_system", expected: "imperial", unitSystem: "metric" });
    for (const target of [{ viewId: "rise" }, { definition: { ...definition } }]) {
      const opened = kernelScheduleEvaluator().open(m, target);
      if (!opened.ok) throw new Error(opened.message);
      const { instance } = opened;
      const cells = () => instance.rows().values.get("rise")?.values;
      expect(cells()).toEqual(["Rise 1'-0\""]);
      expect(instance.apply(metric, [])).toEqual({ kind: "reset" });
      expect(cells()).toEqual(["Rise 305 mm"]);
      expect(instance.apply(metric, [])).toEqual({ kind: "unchanged" });
      expect(instance.apply(m, [])).toEqual({ kind: "reset" });
      expect(cells()).toEqual(["Rise 1'-0\""]);
    }
  });

  it("refreshes computed terminal labels when only connector tolerance changes", () => {
    const registry = builtinRegistryBuilder().addProvider({
      id: "test-terminal-label",
      fields: [{
        path: "mark", label: "Connection", classes: ["mep.air_terminal"], valueType: "text",
        writer: { kind: "none", reason: "Checked against the project tolerance" },
        read: (_, ctx) => (ctx.connectorToleranceMm ?? 0) >= 20 ? "Within tolerance" : "Outside tolerance",
      }],
    }).build();
    const definition: ScheduleDefinitionV2 = {
      ...scheduleV1ToV2(TERMINALS), name: "Connection",
      source: { kind: "classes", classes: ["mep.air_terminal"], includeSubclasses: true },
      filters: [], sort: [], groups: [], itemize: true, display: { textSizeMm: 2.5, emptyText: "NONE" },
      columns: [{ id: "connection", kind: "field", path: "mark" }],
    };
    const m = run(createDemoModel(), { type: "create_view", viewId: "connection", name: "Connection", viewType: "schedule", props: { scheduleV2: definition } });
    const loose = { ...m, settings: { ...m.settings, connectorToleranceMm: 25 } };
    const tight = { ...m, settings: { ...m.settings, connectorToleranceMm: 10 } };
    for (const target of [{ viewId: "connection" }, { definition: { ...definition } }]) {
      const opened = kernelScheduleEvaluator({ registry }).open(loose, target);
      if (!opened.ok) throw new Error(opened.message);
      const { instance } = opened;
      const first = () => instance.rows().values.get("connection")?.values[0];
      expect(first()).toBe("Within tolerance");
      expect(instance.apply(tight, [])).toEqual({ kind: "reset" });
      expect(first()).toBe("Outside tolerance");
      expect(instance.apply(tight, [])).toEqual({ kind: "unchanged" });
      expect(instance.apply(loose, [])).toEqual({ kind: "reset" });
      expect(first()).toBe("Within tolerance");
    }
  });

  it("opens a v1 view converted in place by set_view_properties", () => {
    let m = run(createDemoModel(), { type: "create_view", viewId: "sched", name: "Terminals", viewType: "schedule", props: { schedule: TERMINALS } });
    const before = kernelScheduleEvaluator().open(m, { viewId: "sched" });
    m = run(m, { type: "set_view_properties", viewId: "sched", props: { scheduleV2: scheduleV1ToV2(TERMINALS) } });
    const after = kernelScheduleEvaluator().open(m, { viewId: "sched" });
    if (!before.ok || !after.ok) throw new Error("schedule did not open");
    expect(after.instance.rows().elementIds).toEqual(before.instance.rows().elementIds);
  });
});
