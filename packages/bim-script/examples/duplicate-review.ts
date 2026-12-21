/** Three duplicate candidates in a synthetic model. See Showcase G-023. */
import { building, checks, defineScript, equipment, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: { clear: { type: "boolean", label: "Separate the sample placements", default: false } },
  run(ctx, { clear }) {
    const { mm } = units;
    const level = building.level(ctx, { name: "Level 1", elevation: mm(0) });
    const point = (x: number, y: number) => ({ x: mm(x - 48000), y: mm(y - 40000) });
    const ids: string[] = [];
    for (const n of [0, 1]) {
      const offset = n * (clear ? 3000 : 20);
      ids.push(building.floor(ctx, { level, thickness: mm(150),
        points: [point(offset, 0), point(offset + 2000, 0), point(offset + 2000, 2000), point(offset, 2000)] }));
      const part = equipment.place(ctx, { level, id: "sample-diffuser-" + n, type: "builtin:supply-diffuser-24@1",
        at: point(1000 + offset, 1000), height: mm(2700), mark: "DIFF-" + n });
      ids.push(part.id);
      const y = 4500 + n * (clear ? 1200 : 100);
      const pipe = routes.along(ctx, { level, domain: "pipe", height: mm(1200), size: routes.pipe(units.in(1), "copper"),
        id: "sample-pipe-" + n, system: { id: "sample-water-" + n, kind: "domestic_cold_water", name: "Sample water " + n },
        points: n ? [point(3000, y), point(1000, y)] : [point(0, y), point(2000, y)] });
      ids.push(pipe.segment(1));
    }
    const report = checks.clashReport(ctx, { ids, types: ["duplicates"] });
    ctx.report("Duplicate candidates", report.by_rule);
    ctx.report("Nearby family", checks.clashReport(ctx, { ids, types: ["nearby_family"] }).total);
    ctx.note({ publicNote: "Review possible duplicate slabs, diffusers and same-service pipes without deleting elements." });
  },
});
