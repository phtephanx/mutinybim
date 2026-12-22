// SPDX-License-Identifier: Apache-2.0
/** Place a wire trough and draw its live one-line. Run with npm run example -- wireway. */
import { building, defineScript, documents, equipment, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  notes: { publicNote: "Place a CT cabinet, wire trough and two disconnects. Draw their live service one-line on E-601." },
  reads: { all: true },
  parameters: {},
  run(ctx) {
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const place = (type: string, name: string, x: number) => equipment.place(ctx, {
      type, level, at: { x: units.ft(x), y: units.ft(4) }, mark: name, values: { panel_name: name },
    });
    const ct = place("builtin:ct-cabinet-meter-800-480@1", "CT-1", 4);
    const trough = place("builtin:wire-trough-480@1", "WIREWAY", 10);
    const ds1 = place("builtin:disconnect-fused-60-480@1", "DS-1", 16);
    const ds2 = place("builtin:disconnect-fused-60-480@1", "DS-2", 19);
    for (const [source, load] of [[ct, trough], [trough, ds1], [trough, ds2]] as const) {
      ctx.edit({ type: "create_service_link", linkId: ctx.id("link"), sourceId: source.id, members: [{ elementId: load.id }] });
    }
    const view = documents.oneLine(ctx, {
      name: "Wireway to two disconnects", live: "one_line", hints: { roots: [ct.id], utility: false },
    });
    const sheet = documents.sheet(ctx, { number: "E-601", name: "Service wireway", discipline: "electrical" });
    documents.place(ctx, sheet, view, { x: units.mm(300), y: units.mm(200) });
    ctx.report("Wireway one-line", documents.printedSize(ctx, view));
  },
});
