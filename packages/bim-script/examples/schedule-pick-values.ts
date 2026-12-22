// SPDX-License-Identifier: Apache-2.0
/**
 * A schedule of a few named things, and one of everything but them (#1296).
 *
 * `in` keeps the rows whose field is any value in a list; `not_in` keeps the
 * rows whose field is none of them. One filter does what took a formula or
 * several schedules (`in`), or a stack of `not_equals` filters (`not_in`).
 *
 * - `value` is a list of 1 to 100 texts. Each one matches as `equals` does:
 *   any letter case, and a number against numbers in the field's own unit.
 * - A blank field is never `in` a list, so `not_in` keeps it, as `not_equals`
 *   does. Add `{ path, op: "present" }` to leave blanks out.
 *
 * On Showcase it lists stacks 1 and 3 of sheet P-111, the two that vent
 * through the header, then the rest; on a new model both are empty.
 * Run it: `npm run example -- schedule-pick-values --showcase`.
 */
import { defineScript, documents } from "@permitzip/bim-script";

const PICKED = ["1", "3"];

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Add a schedule of the picked stacks, and one of the other stacks." });
    const stacks = {
      classes: ["mep.pipe"],
      columns: ["stack.number", "stack.name", "stack.size", "stack.level_range", "stack.dfu"],
      sort: ["stack.number"],
      // One row per stack, however many pieces it is drawn in.
      groups: [{ path: "stack.number", header: false, footer: false }],
      itemize: false,
      // Count would list pipe pieces, not stacks. Keep each stack's total instead.
      showAutoCount: false,
      totals: true,
    };
    const picked = documents.schedule(ctx, {
      ...stacks, id: "sched-picked-stacks", name: "Picked Stacks",
      filters: [{ path: "stack.number", op: "in", value: PICKED }],
    });
    const others = documents.schedule(ctx, {
      ...stacks, id: "sched-other-stacks", name: "Other Stacks",
      filters: [{ path: "stack.number", op: "present" }, { path: "stack.number", op: "not_in", value: PICKED }],
    });
    const numbers = (schedule: string) => documents.scheduleRows(ctx, schedule).rows.map((r) => r.cells.stack_number);
    ctx.report("Picked stacks", numbers(picked));
    ctx.report("Other stacks", numbers(others));
    ctx.label("Schedules of the picked stacks and of the others");
  },
});
