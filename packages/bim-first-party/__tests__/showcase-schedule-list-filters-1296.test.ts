/**
 * @jest-environment node
 *
 * Showcase schedules that filter by a list of values (#1296): P-111 picks two
 * stacks by number with one `in`; the footing schedule (S-101) and the air
 * device schedule (M-101) leave the study groups out with one `not_in`, and
 * list just what a `not_equals` for each group would.
 */
import type { ModelState, ScheduleDefinitionV2, ScheduleFilter } from "@permitzip/bim-kernel";
import { openScheduleWithFallback } from "@permitzip/bim-kernel/schedules";
import { FOUNDATION_TYPES_GROUP } from "../src/seed/showcase-foundation-types";
import { EXCLUDE_SECONDARY_GIRDER } from "../src/seed/showcase-secondary-girder";
import { createShowcaseDemoModel } from "../src/seed";

describe("Showcase schedules that filter by a list of values", () => {
  let m: ModelState;
  beforeAll(() => {
    m = createShowcaseDemoModel();
  });

  const definitionOf = (viewId: string): ScheduleDefinitionV2 => {
    const view = m.elements[viewId];
    if (view?.kind !== "view" || !view.props?.scheduleV2) throw new Error(`no schedule ${viewId}`);
    return view.props.scheduleV2;
  };
  const rowsOf = (viewId: string, def: ScheduleDefinitionV2) => openScheduleWithFallback(m, def, { viewId, revision: m.revision }).rows();

  it("P-111 lists stacks 1 and 3, whose vents join stack 2's, and not stack 2", () => {
    const def = definitionOf("sched-p109-header-stacks");
    expect(def.filters).toContainEqual({ path: "stack.number", op: "in", value: ["1", "3"] });
    const set = rowsOf("sched-p109-header-stacks", def);
    const number = set.values.get("number");
    expect(number?.type === "text" ? [...number.values] : null).toEqual(["1", "3"]);
    expect(set.totals?.get("dfu")?.value).toBe(16);
  });

  it.each(["view-sched-footings", "view-sched-air"])("%s leaves the same rows out as one not_equals per group", (viewId) => {
    const def = definitionOf(viewId);
    expect(def.filters.filter((f) => f.op === "not_in")).toHaveLength(1);
    if (viewId === "view-sched-footings") {
      expect(def.filters).toContainEqual({ path: "group_id", op: "not_in", value: expect.arrayContaining([FOUNDATION_TYPES_GROUP, EXCLUDE_SECONDARY_GIRDER.value]) });
    }
    const oneByOne = def.filters.flatMap((f): ScheduleFilter[] => (f.op === "not_in" ? f.value.map((value) => ({ path: f.path, op: "not_equals" as const, value })) : [f]));
    expect(oneByOne.length).toBeGreaterThan(def.filters.length);
    const now = rowsOf(viewId, def);
    expect(now.rowCount).toBeGreaterThan(0);
    expect(now.rowElementIds ?? now.elementIds).toEqual((({ rowElementIds, elementIds }) => rowElementIds ?? elementIds)(rowsOf(viewId, { ...def, filters: oneByOne })));
  });
});
