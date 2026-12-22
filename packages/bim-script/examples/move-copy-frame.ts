// SPDX-License-Identifier: Apache-2.0
/** Move a bay of columns, girder and footings, then copy it. Run with npm run example -- move-copy-frame. */
import { building, defineScript, units } from "@permitzip/bim-script";

const { mm } = units;
const at = (x: number, y: number) => ({ x: mm(x), y: mm(y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["beam", "column", "component"] },
  notes: { publicNote: "Moved a synthetic bay and copied it to the next grid line." },
  run(ctx) {
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: mm(0) });
    const columns = [0, 6000].map((x) =>
      building.column(ctx, { level, at: at(90000 + x, 0), width: mm(400), depth: mm(400), height: mm(3600) }),
    );
    const girder = building.beam(ctx, { level, from: at(90000, 0), to: at(96000, 0), width: mm(200), depth: mm(450) });
    const footings = columns.map((column, i) => {
      const id = ctx.id("footing");
      ctx.edit({ type: "create_element", elementId: id, kind: "component", classId: "struct.footing", category: "footing", levelId: level,
        placement: { kind: "point", position: { x: 90000 + i * 6000, y: 0 } }, size: { widthMm: 1500, depthMm: 1500 } });
      ctx.edit({ type: "set_element_anchor", elementId: id, anchor: { kind: "element", id: column } });
      return id;
    });
    // The footings are anchored to their columns, so they follow without being named.
    building.moveMembers(ctx, [...columns, girder], at(0, 2000));
    const copies = building.copyMembers(ctx, [...columns, girder, ...footings], at(0, 8000));
    ctx.report("Bay", { moved: [...columns, girder], copies });
    ctx.label("Move a bay and copy it to the next grid line");
  },
});
