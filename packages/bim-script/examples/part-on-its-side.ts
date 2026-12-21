// SPDX-License-Identifier: Apache-2.0
/**
 * A part stood on its side keeps its own shape.
 *
 * A part type whose solid is an outline pushed up (an extrusion: every prism
 * brought in from an IFC file, and many catalogue parts) can be placed on its
 * side (`mount: "on_side"`). Its outline becomes the cross-section, lying
 * along the part's x. The 3D view, sections, clash, mesh export and IFC
 * export all keep that shape, never the box around it. A prism lying level in
 * an IFC file (a sleeper, a kerb, a timber) comes in the same way.
 *
 * This script saves an L-shaped precast unit (a 600 mm foot and a 600 mm
 * upstand, each 150 mm thick, 2 m long), lays it on its side, and runs two
 * 2 in. pipes along it:
 *
 * - OS-1 in the L's open corner: inside the unit's box, clear of the unit. No clash.
 * - OS-2 through the unit's foot: a hard clash.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- part-on-its-side`.
 */
import { building, checks, defineScript, equipment, routes, units } from "@permitzip/bim-script";

const { mm, in: inch } = units;
// Far from the Showcase campus and the other examples.
const X0 = 912_000;
const Y0 = 640_000;
const TYPE = "example.precast-l-unit";
// The outline as the type stands: x is its height once laid on its side, y across it.
const L_OUTLINE: [number, number][] = [[0, -300], [150, -300], [150, 150], [600, 150], [600, 300], [0, 300]];

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["part", "part_type", "run_segment", "run_fitting", "mep_system"] },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { id: "on-side-level", name: "On-side example level", elevation: mm(0) });
    ctx.edit({
      type: "save_part_types",
      label: "An L-shaped precast unit",
      types: [{
        typeId: TYPE,
        definition: {
          familyName: "Precast L unit", typeName: "600 x 600 x 150, 2 m", category: "generic",
          typeParams: [], typeValues: {}, instanceParams: [], connectors: [],
          geometry: [{ kind: "extrusion", profile: L_OUTLINE, z: 0, height: 2000, material: "architecture.concrete_slab" }],
          symbol: [{ kind: "polyline", points: L_OUTLINE, closed: true }],
          tagFields: ["mark"],
          source: { kind: "script", key: "part-on-its-side" },
        },
      }],
    });
    // On its side it lies along x from 2 m behind its point to its point; across y from -300 to 300; up z from 0 to 600.
    // Its foot is z 0 to 150 across the whole width; its upstand y 150 to 300 all the way up. The open corner is the rest.
    const unit = equipment.place(ctx, { level, type: TYPE, at: { x: mm(X0), y: mm(Y0) }, mount: "on_side", mark: "L-1" });

    const pipe = (mark: string, y: number, z: number) =>
      routes.along(ctx, {
        level, domain: "pipe", size: routes.pipe(inch(2), "copper"), height: mm(z),
        system: { id: `on-side-${mark}`, kind: "domestic_cold_water", name: mark },
        points: [{ x: mm(X0 - 1800), y: mm(Y0 + y) }, { x: mm(X0 - 200), y: mm(Y0 + y) }],
      }).segment(1);
    const clear = pipe("OS-1", 0, 400);
    const through = pipe("OS-2", 100, 75);

    const hard = (id: string) => checks.clashes(ctx, { ids: [id], types: ["hard"], involving: true }).filter((f) => f.elementIds.includes(unit.id));
    ctx.report("L unit on its side", {
      "OS-1 in the open corner": hard(clear).length,
      "OS-2 through the foot": hard(through).length,
    });
    ctx.note({ publicNote: "Lay an L-shaped part on its side and check pipes against its real shape, not its box." });
    ctx.label("A part on its side: an L-shaped precast unit, a pipe in its open corner and one through its foot");
  },
});
