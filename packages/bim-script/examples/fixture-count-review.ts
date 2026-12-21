// SPDX-License-Identifier: Apache-2.0
// Compare the modelled plumbing fixtures with the counts a fixture table requires for an occupant load.
// The table below is synthetic: replace its rows and source with the ones your code official accepts.
// The kit ships no code table. Needs a licensed reviewer before a result is relied on.
import { building, defineScript, equipment, plumbing, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    // Outside the building in the Showcase demo: a synthetic toilet room with one water closet and one lavatory.
    const at = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });
    equipment.place(ctx, { level, type: "builtin:plumbing-wc-flush-tank@1", at: at(700, 700), mark: "WC-DEMO-1" });
    equipment.place(ctx, { level, type: "builtin:plumbing-lavatory@1", at: at(704, 700), mark: "L-DEMO-1" });

    const check = plumbing.requiredFixtures(ctx, {
      occupantLoad: 20,
      occupantLoadSource: "Synthetic code analysis, sheet G-001 (example)",
      table: {
        source: "Synthetic example table, not a code table",
        rows: [
          { fromOccupants: 0, required: { wc: 1, lavatory: 1 } },
          { fromOccupants: 16, required: { wc: 2, lavatory: 1 } },
        ],
      },
    });
    ctx.report("Required fixtures", { status: check.status, row: check.row, groups: check.groups, findings: check.findings, table: check.tableSource, load: check.occupantLoadSource });
    ctx.note({ publicNote: "Demonstrate a fixture count check against a synthetic fixture table." });
    ctx.label(`Fixture count: ${check.status}${check.findings.length ? `, ${check.findings.length} finding` : ""}`);
  },
});
