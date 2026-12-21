/**
 * A rectangular supply drop straight down out of a rooftop unit, through the
 * framed opening in the cap slab under it. The drop is 600 x 300 mm with its
 * 600 mm running north to south, as the opening in the unit's base says. A
 * plumb duct has no "level" to square its section to, so the clash check
 * tests it in the section it is drawn with (3D, sheets and IFC), not with
 * its width turned to plan X.
 *
 * RTU-1's opening is 500 mm east to west by 800 mm: 100 mm clear of the bare
 * duct on every side (room for a project's default 2 in. wrap), so the drop
 * has no clash finding. RTU-2's opening is the same one turned a quarter
 * turn, 800 x 500 mm: the drop stands 50 mm into the slab on its north and
 * south sides, a `clash-hard`.
 *
 * Run locally with `npm run example -- rooftop-drop-through-curb`.
 */
import { building, checks, defineScript, equipment, parts, routes, units } from "@permitzip/bim-script";

const { mm } = units;
// Plan in mm, clear of anything else in the model.
const at = (x: number, y: number) => ({ x: mm(740_000 + x), y: mm(y) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
/** The drop: 600 mm along the unit's Y by 300 mm. */
const DROP = { width: 600, height: 300 };

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["slab", "part", "part_type", "run_segment", "run_fitting", "mep_system"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Compare one synthetic supply drop through two framed slab openings for clash review. Verify actual curb and opening dimensions separately." });
    const level = building.level(ctx, { name: "Level 1", elevation: mm(0) });

    // A curb-mounted unit, a plain box, with one rectangular supply opening in its base.
    const unit = parts.part("Rooftop unit", { type: "Curb-mounted, bottom supply", category: "mechanical_equipment" });
    unit.box({ length: mm(1500), width: mm(1500), height: mm(1000) });
    unit.connector("bottom", { id: "supply", label: "Supply air", domain: "duct", systemKind: "supply_air", shape: "rect", width: mm(DROP.width), height: mm(DROP.height), flowDirection: "out" });
    ctx.edit({ type: "save_part_types", label: "Rooftop unit", types: [{ typeId: "example.rooftop-unit.bottom-supply", definition: unit.build() }] });

    // A 3.6 m x 1.8 m cap at x0 (mm east) with one opening `x` by `y` mm under the unit, the unit on it, and its drop.
    const drop = (name: string, x0: number, opening: { x: number; y: number }) => {
      const cx = x0 + 900;
      const cap = building.floor(ctx, {
        level, points: rect(x0, 0, x0 + 3600, 1800), thickness: mm(200), mark: `CURB CAP ${name}`,
        holes: [rect(cx - opening.x / 2, 900 - opening.y / 2, cx + opening.x / 2, 900 + opening.y / 2)],
      });
      const rtu = equipment.place(ctx, { level, type: "example.rooftop-unit.bottom-supply", at: at(cx, 900), mark: `RTU-${name}`, onSlab: cap });
      // Straight down out of the unit's base to 1.5 m below the slab's top, capped there.
      const run = routes.along(ctx, {
        id: `rooftop-drop-${name}`, level, domain: "duct", size: routes.rect(mm(DROP.width), mm(DROP.height)),
        system: { id: `rooftop-drop-sa-${name}`, kind: "supply_air", name: `Supply air ${name}` },
        height: mm(-1500), from: routes.atConnector(rtu.id, "supply"), points: [], capEnd: true,
      });
      return { cap, unit: rtu.id, duct: run.segment(1) };
    };
    const clear = drop("1", 0, { x: 500, y: 800 });
    const tight = drop("2", 5000, { x: 800, y: 500 });

    // The hard clashes each drop is in.
    const found = checks.clashes(ctx, { ids: [clear.duct, tight.duct], involving: true, types: ["hard"] })
      .map((f) => ({ rule: f.rule, elements: f.elementIds, message: f.message }));
    ctx.report("Drops", { clear, tight });
    ctx.report("Hard clashes", found);
    ctx.label(`Rooftop unit drops through framed openings: ${found.length} hard clash(es)`);
  },
});
