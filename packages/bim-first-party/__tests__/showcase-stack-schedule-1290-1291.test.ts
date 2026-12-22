/**
 * @jest-environment node
 *
 * Showcase G-026, Plumbing Riser & Stack Loads: the stack schedule a reviewer
 * sees on the product demo.
 * - #1290: level ranges and floor counts are building stories; the L1 Ceiling
 *   and Roof datums are never floors.
 * - #1291: each combined row and the grand total count every stack's DFU once,
 *   never once per piece the stack is drawn in.
 */
import { evaluateScheduleV2, type ModelState, type ScheduleDefinitionV2 } from "@permitzip/bim-kernel";
import { openScheduleWithFallback } from "@permitzip/bim-kernel/schedules";
import { resolveStackField, stackOwnerOf } from "@permitzip/bim-pack-plumbing";
import { createShowcaseDemoModel } from "../src/seed";
import { VENT_HEADER_GROUP } from "../src/seed/showcase-vent-header";

describe("Showcase G-026: stack schedule over building stories, DFU once per stack", () => {
  let m: ModelState;
  let def: ScheduleDefinitionV2;
  beforeAll(() => {
    m = createShowcaseDemoModel();
    const view = m.elements["sched-plumbing-riser-loads"];
    if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error("no G-026 stack schedule");
    def = view.props.scheduleV2;
  });

  it("keeps the three worked stacks on P-111 separately schedulable", () => {
    const study: ScheduleDefinitionV2 = {
      ...def,
      filters: [{ path: "stack.level_range", op: "present" }, { path: "group_id", op: "equals", value: VENT_HEADER_GROUP }],
    };
    const rows = openScheduleWithFallback(m, study, { viewId: "study-only", revision: m.revision }).rows();
    expect(rows.totals?.get("dfu")?.value).toBe(24);
  });

  it("prints building stories only, and a DFU total that is each stack's DFU summed once", () => {
    const set = openScheduleWithFallback(m, def, { viewId: "sched-plumbing-riser-loads", revision: m.revision }).rows();
    const printed = evaluateScheduleV2(set, def, m.settings.unitSystem);
    expect(set.values.has("count")).toBe(false);
    expect(printed.rows[0]).toHaveLength(def.columns.length);
    const col = (id: string) => def.columns.findIndex((c) => c.id === id);
    const ranges = printed.rows.map((r) => r[col("level_range")]);
    expect(ranges.some((r) => /Ceiling|Roof/.test(String(r)))).toBe(false);
    expect(printed.rows.at(-1)?.[0]).toBe("GRAND TOTAL");

    // Independent sum: each stack's own DFU read off its pieces, once per stack.
    const perStack = new Map<string, number>();
    for (const id of (set.rowElementIds ?? []).flat()) {
      const owner = stackOwnerOf(m.elements, id);
      const dfu = resolveStackField(m.elements, id, "stack.dfu")?.value;
      if (owner && typeof dfu === "number" && !perStack.has(owner)) perStack.set(owner, dfu);
    }
    expect(perStack.size).toBeGreaterThan(1);
    const once = [...perStack.values()].reduce((a, b) => a + b, 0);
    expect(set.totals?.get("dfu")?.value).toBe(once);

    // A stack drawn in several pieces: its row's DFU is the stack's, not a multiple of it.
    const sanitary = printed.rows.find((r) => r[0] === "Sanitary" && r[col("level_range")] === "Level 1");
    expect(sanitary?.[col("dfu")]).toBe("17.0 DFU");
    expect(set.totals?.get("dfu")?.value).toBe(19);
  });
});
