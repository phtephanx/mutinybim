// SPDX-License-Identifier: Apache-2.0
// A vertical damper beside the shaft takeoffs, as on Showcase sheet M-203.
import { building, defineScript, mechanical, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "route",
  reads: { levels: true, kinds: ["part", "part_type", "mep_system", "run_segment", "run_fitting"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Demonstrate a volume damper on a vertical supply drop." });
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const at = { x: units.mm(315000), y: units.mm(250000) };
    const run = routes.along(ctx, {
      id: "demo-drop", level, domain: "duct", size: routes.round(units.in(6)),
      system: { id: "demo-drop-supply", name: "Supply drop", kind: "supply_air" },
      height: units.mm(3500), points: [at, { ...at, height: units.mm(1500) }],
    });
    const damper = mechanical.placeDamper(ctx, { segment: run.segment(1), mark: "VD-DROP", kind: "volume", fraction: 0.5 });
    ctx.report("Vertical damper", { part: damper.id, type: damper.typeId, stationMm: damper.atMm });
  },
});
