// SPDX-License-Identifier: Apache-2.0
// Foundation types: one schedule row per construction type, however many footings, pedestals or piers name it.
// A type is an element type that names the class "struct.foundation_type". Its mark, dimensions and reinforcement
// are the engineer's entries and are kept exactly as typed; nothing is designed or completed. A footing that names
// the type prints the type's mark on the plan, and a mark change reaches all of them. Concrete quantities sum every
// placed footing, so the Concrete Quantity Summary counts instances, not types.
import { building, defineScript, units } from "@permitzip/bim-script";

/** Kernel commands take plain millimetres. */
const mm = (inches: number) => Math.round(units.in_(units.in(inches), "mm") * 1000) / 1000;
const at = (xFt: number, yFt: number) => ({ x: mm((2600 + xFt) * 12), y: mm((1800 + yFt) * 12) });

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["component", "element_type"] },
  parameters: {},
  notes: { publicNote: "Demonstrate type-based foundation schedules on synthetic footings: F5.0 and its alternate F5.0A, one continuous footing and one pier." },
  run(ctx) {
    const level = building.level(ctx, { id: "EXAMPLE-FND-L1", name: "Foundation types example", elevation: units.ft(0) });
    // F5.0 and its alternate F5.0A share a plan size and differ in thickness and bottom bars: two types, so two rows.
    const f5 = building.foundationType(ctx, { id: "EXAMPLE-FND-F5", family: "pad", width: units.ft(5), depth: units.ft(5), thickness: units.in(18), topReinf: '#6 @ 12" OC EW', bottomReinf: '#6 @ 12" OC EW' });
    const f5a = building.duplicateFoundationType(ctx, f5.id);
    // The copy is a new type with the next alternate mark: change it, then assign it. The original is untouched.
    ctx.edit({ type: "set_element_values", elementIds: [f5a.id], values: { "struct.footing_thickness_mm": mm(24), "struct.fnd_bottom_reinf": '#7 @ 12" OC EW' } });
    const cf = building.foundationType(ctx, { id: "EXAMPLE-FND-CF", family: "continuous", width: units.ft(3), thickness: units.in(18), topReinf: '#6 @ 12" T&B EW', bottomReinf: '#6 @ 12" T&B EW' });
    const p1 = building.foundationType(ctx, { id: "EXAMPLE-FND-P1", family: "pier", width: units.in(24), penetration: units.ft(3), height: units.in(36), vertReinf: "(6) #6", ties: '#3 AT 12" OC' });
    const footing = (id: string, x: number, y: number, wIn: number, dIn: number, typeId: string, classId = "struct.footing_pad") =>
      ctx.edit({ type: "create_element", elementId: id, kind: "component", category: "footing", classId, levelId: level, typeId, placement: { kind: "point", position: at(x, y) }, size: { widthMm: mm(wIn), depthMm: mm(dIn) } });
    footing("EXAMPLE-FND-A", 0, 0, 60, 60, f5.id);
    footing("EXAMPLE-FND-B", 12, 0, 60, 60, f5.id);
    footing("EXAMPLE-FND-C", 24, 0, 60, 60, f5a.id);
    footing("EXAMPLE-FND-S", 0, 14, 240, 36, cf.id, "struct.footing");
    ctx.edit({ type: "create_element", elementId: "EXAMPLE-FND-PIER", kind: "component", category: "pedestal", classId: "struct.pedestal", levelId: level, typeId: p1.id, placement: { kind: "point", position: at(36, 0) }, size: { widthMm: mm(24), depthMm: mm(24) } });
    // One tag style for every foundation element: the type's mark, or the mark typed on an element with no type.
    ctx.edit({ type: "create_tag_style", styleId: "EXAMPLE-FND-TAG", name: "Foundation type mark", box: "none", lines: ["{fnd.tag_mark}"] });
    ctx.report("Foundation types", { note: "Footings A and B print F5.0 and C prints F5.0A. Renaming the type F5.0 renames both tags. The Pad Footing Schedule has two rows for three footings." });
    ctx.label("Define foundation types, place footings that name them and add the mark tag style");
  },
});
