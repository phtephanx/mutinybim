/**
 * Roof exhaust fans over shaft openings: two 3.6 m x 1.8 m concrete cap
 * slabs, each with a 1.2 m square shaft opening, and a fan standing on each
 * cap (`equipment.place` with `onSlab`) centred over its opening. The
 * placement check reads each fan's footprint against the opening: EF-1's
 * 1.5 m curb bears on the slab round the opening, so it stands on the cap
 * and has no finding. EF-2 is 1.0 m square, all of it over the 1.2 m
 * opening: a warning that it is over an opening in its host slab, never
 * that the host is gone (that is said only when the slab is deleted).
 *
 * Run locally with `npm run example -- fan-over-shaft-opening`.
 */
import { building, checks, defineScript, equipment, parts, units } from "@permitzip/bim-script";

const { mm } = units;
// Plan in mm, clear of anything else in the model.
const at = (x: number, y: number) => ({ x: mm(700_000 + x), y: mm(y) });
const rect = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["slab", "part", "part_type"] },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Compare two synthetic fan footprints over equal shaft openings for placement review. Actual support requires separate verification." });
    const level = building.level(ctx, { name: "Level 1", elevation: mm(0) });
    // A cap at x0 (mm east), its opening centred 900 mm from its west and south edges.
    const cap = (x0: number, mark: string) =>
      building.floor(ctx, { level, points: rect(x0, 0, x0 + 3600, 1800), holes: [rect(x0 + 300, 300, x0 + 1500, 1500)], thickness: mm(200), mark });
    const capA = cap(0, "SHAFT CAP 1");
    const capB = cap(5000, "SHAFT CAP 2");

    // Two curb-mounted fans, square boxes: a 1.5 m curb, and a 1.0 m one that fits inside the opening.
    const types = [1500, 1000].map((side) => {
      const fan = parts.part("Roof exhaust fan", { type: `Curb-mounted, ${side} mm`, category: "mechanical_equipment" });
      fan.box({ length: mm(side), width: mm(side), height: mm(700) });
      return { typeId: `example.exhaust-fan.${side}`, definition: fan.build() };
    });
    ctx.edit({ type: "save_part_types", label: "Roof exhaust fans", types });

    const ef1 = equipment.place(ctx, { level, type: "example.exhaust-fan.1500", at: at(900, 900), mark: "EF-1", onSlab: capA });
    const ef2 = equipment.place(ctx, { level, type: "example.exhaust-fan.1000", at: at(5900, 900), mark: "EF-2", onSlab: capB });

    // The placement rules (floating-equipment, outside-building, buried-equipment) on the two fans.
    const found = checks.clashes(ctx, { ids: [ef1.id, ef2.id], involving: true, types: ["placement"] });
    ctx.report("Placement findings", found.map((f) => ({ rule: f.rule, severity: f.severity, message: f.message })));
    // EF-1 stands on its cap: its floor is the cap's top.
    ctx.report("EF-1 stands on", building.surfacesAt(ctx, { element: ef1.id }).floor);
    ctx.label("Roof exhaust fans over shaft openings in their cap slabs");
  },
});
