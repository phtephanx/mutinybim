// SPDX-License-Identifier: Apache-2.0
/**
 * Why does a foundation plan show roof-level bracing and tags?
 *
 * `documents.planVisibility(plan)` says, element by element and tag by tag, what
 * a plan draws and why, and names the view setting that changes it. This script
 * builds a small synthetic warehouse bay (a column and a tie beam 1 ft above
 * Level 1 (PV-BR1), a brace raised to 24 ft on the same level (PV-BR2), a tag on each) and a
 * "foundation" plan with a bounded view range (cut 600 mm, bottom -1500 mm,
 * top 1200 mm, structure discipline). The raised brace (PV-BR2) is above that range and
 * is left off, and its tag with it; the column, PV-BR1 and its tag stay.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- plan-visibility-explainer`.
 */
import { building, defineScript, documents, units } from "@permitzip/bim-script";

const ft = units.ft;
// Far outside the Showcase campus and the other examples.
const X0 = 1200;
const Y0 = 900;
const at = (x: number, y: number) => ({ x: ft(X0 + x), y: ft(Y0 + y) });

export default defineScript({
  kind: "layout",
  reads: { all: true },
  run(ctx) {
    const l1 = ctx.model.levels().find((l) => l.kind === "level" && l.name === "Level 1")?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });

    building.column(ctx, { level: l1, at: at(0, 0), width: ft(1), depth: ft(1), height: ft(20), mark: "PV-C1" });
    const low = building.beam(ctx, { level: l1, from: at(0, 0), to: at(20, 0), mark: "PV-BR1", baseOffset: ft(1) });
    const high = building.beam(ctx, { level: l1, from: at(0, 10), to: at(20, 10), mark: "PV-BR2", baseOffset: ft(24) });

    const plan = documents.planView(ctx, {
      level: l1,
      name: "Visibility Example Foundation Plan",
      discipline: "structure",
      cutHeight: units.mm(600),
      viewBottom: units.mm(-1500),
      viewTop: units.mm(1200),
    });
    documents.tag(ctx, { view: plan, element: low, at: at(10, 2) });
    documents.tag(ctx, { view: plan, element: high, at: at(10, 12) });

    const report = documents.planVisibility(ctx, plan);
    ctx.report("Plan visibility", {
      range: report.range,
      elements: report.elements.map((e) => ({ mark: e.mark ?? e.id, drawn: e.drawn, reason: e.reason })),
      tags: report.tags.map((t) => ({ host: t.hostId, drawn: t.drawn })),
      findings: report.findings.map((f) => ({ code: f.code, fix: f.fix })),
    });
  },
});
