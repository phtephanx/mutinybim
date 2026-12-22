// SPDX-License-Identifier: Apache-2.0
// Slab types: thickness and reinforcement on the type, the TOSC elevation on each slab, one tag style that prints
// either the direct note (default) or the type key, and a legend. Values are the engineer's
// entries; nothing is inferred from thickness. Slab notes cover solid concrete only; set
// "struct.slab_concrete_material" to a custom concrete's "material.id" on the type or slab. Layered floors are not noted.
import { building, defineScript, documents, units } from "@permitzip/bim-script";

/** Kernel commands take plain millimetres. */
const mm = (inches: number) => Math.round(units.in_(units.in(inches), "mm") * 1000) / 1000;
const at = (xFt: number, yFt: number) => ({ x: mm((2400 + xFt) * 12), y: mm((1800 + yFt) * 12) });
const rect = (x: number, y: number, w: number, d: number) => [at(x, y), at(x + w, y), at(x + w, y + d), at(x, y + d)];

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["slab", "element_type", "view"] },
  parameters: {},
  notes: { publicNote: "Demonstrate per-slab elevations and a shared annotation style on two synthetic slabs of one type." },
  run(ctx) {
    const level = building.level(ctx, { id: "EXAMPLE-SLAB-TYPES-L1", name: "Slab types example", elevation: units.ft(100) });
    // A slab type is an element type for slabs. Its size is the thickness; its values are what the engineer entered.
    ctx.edit({
      type: "create_element_type", typeId: "EXAMPLE-SLAB-S1", name: "Slab S1", forKinds: ["slab"], size: { thicknessMm: mm(5) },
      values: { "struct.slab_mark": "S1", "struct.slab_rebar_size": "#4", "struct.slab_rebar_spacing": mm(12), "struct.slab_rebar_direction": "EW", "struct.slab_rebar_layer": "top", "struct.slab_notes": "TYPICAL SLAB" },
    });
    // Two slabs of one type: the type owns the thickness and bars, each slab owns its own elevation.
    for (const [id, x, dropIn] of [["EXAMPLE-SLAB-A", 0, 0], ["EXAMPLE-SLAB-B", 24, -6]] as const) {
      ctx.edit({ type: "create_element", elementId: id, kind: "slab", levelId: level, typeId: "EXAMPLE-SLAB-S1", placement: { kind: "area", outline: rect(x, 0, 20, 14) }, values: { "material.id": "architecture.concrete_slab" } });
      ctx.edit({ type: "set_element_placement", elementId: id, placement: { kind: "area", levelId: level, outline: rect(x, 0, 20, 14), offsetMm: mm(dropIn), vertical: "top" } });
    }
    // One tag style for every slab: "struct.slab_annotation" = "mark" on a type or a slab swaps the note for the key.
    ctx.edit({ type: "create_tag_style", styleId: "EXAMPLE-SLAB-TAG", name: "Slab note or key", box: "none", lines: ["{struct.slab_tag_mark}", "{struct.slab_tag_tosc}", "{struct.slab_tag_note}", "{struct.slab_tag_custom}"] });
    // Keep the takeoff scoped to this example even if the project already has other S1 slabs.
    const groupId = "EXAMPLE-SLAB-GROUP";
    ctx.edit({ type: "create_group", groupId, name: "Example slabs", description: "", defaultVisibility: "show" });
    ctx.edit({ type: "assign_elements_to_group", ids: ["EXAMPLE-SLAB-A", "EXAMPLE-SLAB-B"], groupId });
    const schedule = documents.schedule(ctx, {
      name: "Example concrete by type", template: "struct:schedule_template:slab_quantity_schedule",
      filters: [{ path: "group_id", op: "equals", value: groupId }],
    });
    ctx.report("Grouped takeoff", schedule);
    ctx.report("Slab types", { note: "Slab A prints TOSC EL = 100'-0\" and Slab B 99'-6\" from the one type S1." });
    ctx.label("Define a slab type, two slabs and the slab note tag style");
  },
});
