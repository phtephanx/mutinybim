// SPDX-License-Identifier: Apache-2.0
/** Check for an unresolved flow split before sizing a shared supply header. */
import { building, checks, defineScript, equipment, parts, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "route",
  reads: { levels: true, kinds: ["part", "part_type", "run_segment", "run_fitting", "mep_system", "load_point", "service_catalog"] },
  parameters: {},
  run(ctx) {
    const review = () => checks.clashes(ctx, { scope: "all", onlyRules: ["parallel-supply-flow"] });
    // The two chillers on Showcase M-152 serve separate loops. Inspect them without editing.
    if (ctx.model.find("show-hall-supply")) {
      ctx.report("M-152 shared headers", review().filter(f => f.elementIds.includes("show-hall-supply")));
      return;
    }
    ctx.note({ publicNote: "Synthetic chilled water header. Confirm how the sources share demand separately." });
    const { ft, in: inch } = units;
    const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: ft(0) });
    const system = { id: "test-supply", kind: "chilled_water_supply", name: "Shared supply" };
    const pipe = { level, domain: "pipe", system, size: routes.pipe(inch(4), "black_steel"), height: ft(10) } as const;
    const port = (id: string, x: number, y: number, source: boolean) => {
      const part = parts.part(source ? "Chiller" : "Coil", { type: id, category: "mechanical_equipment" });
      part.box({ length: ft(2), width: ft(2), height: ft(2) });
      part.connector(source ? "front" : "back", {
        id: "water", label: "Water", domain: "pipe", systemKind: system.kind, shape: "round", diameter: inch(4),
        ...(source ? { role: "source", flowDirection: "out" } : { role: "load", flowDirection: "in", flow: 150 }),
      });
      return equipment.place(ctx, { id, level, type: "example." + id, definition: part.build(), at: at(x, y), height: ft(9) }).connector("water");
    };
    const header = routes.along(ctx, { ...pipe, id: "header", from: port("north", 0, 20, true), to: port("south", 0, 0, true),
      points: [at(10, 20), at(10, 0)] });
    ctx.report("Unloaded header", review());
    routes.branch(ctx, { ...pipe, id: "main", trunk: header.segment(2), points: [at(10, 10)], to: port("coil", 30, 10, false) });
    ctx.report("Shared header serving 150 GPM", review());
  },
});
