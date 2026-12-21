// SPDX-License-Identifier: Apache-2.0
/** Compare two straight runs inside a named service chase.
 * Check openings, structure, fittings and other interferences separately. */
import { building, checks, defineScript, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "route",
  reads: { levels: true },
  parameters: {},
  run(ctx) {
    ctx.label("Check insulated pipes between two walls");
    ctx.note({ publicNote: "Compare a centered run and an offset run to reserve space for insulation between a pair of parallel walls." });
    const level = building.level(ctx, { name: "Service chase sample", elevation: units.mm(0) });
    const xy = (x: number, y: number) => ({ x: units.mm(225_000 + x), y: units.mm(25_000 + y) });
    const wall = (y: number) => building.wall(ctx, {
      level, from: xy(0, y), to: xy(5000, y), thickness: units.mm(100), height: units.mm(3000),
    });
    const first = wall(0);
    const second = wall(250);
    const system = { id: ctx.id("sample"), kind: "domestic_cold_water", name: "Clearance sample" };
    const sample = (offset: number, height: number) => {
      const run = routes.along(ctx, {
        level, domain: "pipe", system, size: routes.pipe(units.in(1), "copper"),
        height: units.mm(height), points: [xy(500, offset), xy(4500, offset)],
      });
      const elementId = run.segment(1);
      ctx.edit({ type: "set_run_insulation", elementId, scope: "piece", insulation: { kind: "wrap", thicknessMm: 12.7 } });
      return elementId;
    };
    // Inner faces at 50 and 200 mm. The 28.575 mm product OD plus wrap
    // gives a 26.9875 mm radius. The offset pipe would project past the face.
    const centered = sample(125, 900);
    const offset = sample(175, 1500);
    const report = checks.routingZones(ctx, {
      segmentIds: [centered, offset], onlyRuleIds: ["sample.chase"],
      rules: [{ id: "sample.chase", label: "Leave 10 mm around the wrapped pipe", severity: "warning",
        appliesTo: { domains: ["pipe"] }, citation: { source: "Sample coordination allowance" },
        allowedZones: ["service_chase"],
        serviceChases: [{ wallIds: [first, second], maxGapMm: 150, clearanceMm: 10 }] }],
    });
    ctx.report("Service chase (mm)", { centered, offset, ...report });
  },
});
