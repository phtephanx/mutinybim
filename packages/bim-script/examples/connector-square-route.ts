// SPDX-License-Identifier: Apache-2.0
/**
 * Pipe a unit set a few degrees off the building's axes, square to the unit.
 *
 * parts.connectorAt reads the condensate connector in model terms: where it
 * is (plan x and y, z above the level and elevation above project zero),
 * which way it faces, its size, and the unit's base height. Its ahead()
 * gives route points out along that facing and to either side of it, so the
 * drain leaves the connector straight and turns 90° square to the unit, with
 * no hand-turned offsets. The kernel takes pipe legs square to what a run
 * joins, as well as to east-west and the working angle. The synthetic unit
 * sits on a stand, turned 6° by default.
 */
import { building, defineScript, equipment, parts, routes, units } from "@permitzip/bim-script";

export default defineScript({
  kind: "route",
  reads: { levels: true, kinds: ["part", "part_type"] },
  parameters: {
    turn_deg: { type: "number", label: "Unit turned by, degrees counter-clockwise", default: 6 },
  },
  run(ctx, { turn_deg }) {
    const typeId = "example.cassette-unit";
    if (ctx.model.find(typeId)) throw new Error("Choose a fresh type ID before running this example again.");
    const level = building.level(ctx, { name: "Level 1", elevation: units.mm(0) });
    const body = parts.part("Fan coil unit", { category: "mechanical_equipment", type: "Synthetic, condensate on the side" });
    body.box({ length: units.in(36), width: units.in(24), height: units.in(14) });
    body.connectorAt({
      id: "condensate", label: "Condensate drain", domain: "pipe", systemKind: "condensate", shape: "round", diameter: units.in(0.75),
      at: [units.in(18), units.in(-6), units.in(3)], facing: [1, 0, 0], flowDirection: "out", role: "source",
    });
    ctx.note({ publicNote: "Synthetic fan coil unit turned off the model's axes, with its condensate drain routed square to it." });
    ctx.edit({ type: "save_part_types", label: "Synthetic fan coil unit", types: [{ typeId, definition: body.build() }] });
    const unit = equipment.place(ctx, {
      level, type: typeId, mark: "FCU-1", at: { x: units.ft(-40), y: units.ft(-40) },
      height: units.ft(7), rotationDeg: turn_deg,
    });

    // The connector where the kernel has it: the unit's rotation and base height already applied.
    const drain = parts.connectorAt(ctx, unit.id, "condensate");
    ctx.report("Condensate connector", {
      xFt: units.in_(drain.x, "ft"), yFt: units.in_(drain.y, "ft"), zAboveLevelFt: units.in_(drain.z, "ft"),
      headingDeg: drain.headingDeg, direction: drain.direction, unitBaseFt: units.in_(drain.part.base, "ft"),
    });

    // Out 2 ft along its facing, 90° left for 4 ft, then on square to the unit for 6 ft: every leg on the unit's own frame.
    routes.along(ctx, {
      id: "cd-fcu-1", level, domain: "pipe", size: routes.pipe(units.in(0.75), "pvc"),
      system: { id: "cd-example", kind: "condensate", name: "Condensate (example)" },
      // The unit supplies condensate by gravity, without a lift pump.
      pumped: false,
      from: unit.connector("condensate"),
      points: [drain.ahead(units.ft(2)), drain.ahead(units.ft(2), units.ft(4)), drain.ahead(units.ft(8), units.ft(4))],
    });
  },
});
