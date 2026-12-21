// SPDX-License-Identifier: Apache-2.0
import { building, defineScript, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["ceiling", "element_type"] },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const p = (x: number, y: number) => ({ x: units.mm(250_000 + x), y: units.mm(260_000 + y) });
    const holes = [40, 65, 90].map((diameter, n) => Array.from({ length: 24 }, (_, i) => {
      const angle = i * Math.PI / 12;
      return p(500 + n * 250 + diameter / 2 * Math.cos(angle), 500 + diameter / 2 * Math.sin(angle));
    }));
    const id = building.ceiling(ctx, {
      level, holes, height: units.mm(2700),
      outline: [p(0, 0), p(4000, 0), p(4000, 3000), p(0, 3000)],
    });
    ctx.report("Openings", building.planArea(ctx, id).holes.length);
    ctx.note({ publicNote: "Keep the small openings in the ceiling so the material quantity excludes the cutouts." });
    ctx.label("Three small openings in a ceiling");
  },
});
