// SPDX-License-Identifier: Apache-2.0
/**
 * Show structural work in ink and other disciplines as halftone context in a
 * saved 3D view. Category visibility overrides still control hidden lines.
 * The W beam and mechanical unit are synthetic and carry no design inputs.
 */
import { building, defineScript, documents, equipment, parts, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["wall", "beam", "part", "part_type", "view"] },
  parameters: {},
  run(ctx) {
    const level = building.level(ctx, { name: "Structural 3D discipline example", elevation: units.ft(0) });
    const wall = building.wall(ctx, {
      level,
      from: { x: units.ft(0), y: units.ft(0) },
      to: { x: units.ft(18), y: units.ft(0) },
      thickness: units.in(8),
      height: units.ft(10),
    });
    const beam = building.beam(ctx, {
      level,
      from: { x: units.ft(0), y: units.ft(8) },
      to: { x: units.ft(18), y: units.ft(8) },
      section: "W12X26",
      classId: "struct.beam_steel",
      baseOffset: units.ft(10),
      mark: "B-1",
    });
    const unitType = parts.part("Synthetic packaged unit", { type: "5 ton box", category: "mechanical_equipment" })
      .box({ length: units.ft(5), width: units.ft(4), height: units.ft(3) })
      .build();
    const typeId = "example.structural-3d.rtu";
    ctx.edit({ type: "save_part_types", label: "Synthetic 3D discipline example unit", types: [{ typeId, definition: unitType }] });
    const unit = equipment.place(ctx, { level, type: typeId, at: { x: units.ft(20), y: units.ft(8) }, height: units.ft(10), mark: "RTU-1" });

    const view = documents.view3d(ctx, { name: "Structural work with discipline context", projection: "orthographic", lookFrom: "south_west" });
    documents.setView(ctx, view, { discipline: "structure" });
    ctx.report("Structural 3D discipline", {
      beam: beam.id,
      architectureContext: wall.id,
      mechanicalContext: unit.id,
      view: documents.viewSettings(ctx, view),
      note: "The beam is in ink; the wall and packaged unit remain visible as halftone context. This demonstrates view display only, not a design check.",
    });
    ctx.label("Show structural work with visible discipline context");
  },
});
