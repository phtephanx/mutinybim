// SPDX-License-Identifier: Apache-2.0
/**
 * Drop a rectangular duct straight out of a rooftop unit into the box below it.
 *
 * Each synthetic unit has a 24" x 12" supply opening on its underside, 24"
 * along the unit's length. A plenum box stands right under it with the same
 * opening on top. routes.along joins the two connectors with `points: []`:
 * one plumb piece, no elbow to say which way its width lies. The drop takes
 * its width from the openings it joins, so its section covers both, on a
 * unit square to the building and on one turned off its axes.
 *
 * routes.section reads which way the piece lies as every view draws it, and
 * parts.connectorAt reads the opening's width direction as the unit is
 * placed. The script compares the two and stops if they differ.
 *
 * Run it: `npm run example -- unit-drop-to-fitting`.
 */
import { building, defineScript, equipment, parts, routes, units } from "@permitzip/bim-script";

const OPENING = { shape: "rect", width: units.in(24), height: units.in(12) } as const;

export default defineScript({
  kind: "route",
  reads: { levels: true, kinds: ["part", "part_type", "run_segment", "run_fitting"] },
  parameters: {
    turn_deg: { type: "number", label: "Second unit turned by, degrees counter-clockwise", default: 30 },
  },
  run(ctx, { turn_deg }) {
    const unitType = "example.unit-drop.rooftop-unit";
    const boxType = "example.unit-drop.plenum-box";
    if (ctx.model.find(unitType) || ctx.model.find(boxType)) throw new Error("Choose fresh type IDs before running this example again.");
    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });

    // The unit: its supply opening on the underside, 24" along the unit's length (its own +X).
    const rtu = parts.part("Rooftop unit", { category: "mechanical_equipment", type: "Synthetic, bottom supply" });
    rtu.box({ length: units.in(72), width: units.in(48), height: units.in(40) });
    rtu.connector("bottom", { id: "supply", label: "Supply air", domain: "duct", systemKind: "supply_air", ...OPENING, widthAxis: [1, 0, 0], flowDirection: "out", role: "source" });

    // The box below: the same opening on top, the same way round.
    const box = parts.part("Supply plenum box", { category: "mechanical_equipment", type: "Synthetic, top feed" });
    box.box({ length: units.in(36), width: units.in(24), height: units.in(18) });
    box.connector("top", { id: "feed", label: "Feed", domain: "duct", systemKind: "supply_air", ...OPENING, widthAxis: [1, 0, 0], flowDirection: "in", role: "load" });

    ctx.note({ publicNote: "Two synthetic rooftop units, each dropped straight into the plenum box below it; the second pair is turned off the model's axes." });
    ctx.edit({ type: "save_part_types", label: "Synthetic rooftop unit and plenum box", types: [{ typeId: unitType, definition: rtu.build() }, { typeId: boxType, definition: box.build() }] });

    const drops = [
      { n: 1, x: 10, turn: 0 },
      { n: 2, x: 30, turn: turn_deg },
    ].map(({ n, x, turn }) => {
      const at = { x: units.ft(x), y: units.ft(10) };
      const unit = equipment.place(ctx, { level, type: unitType, mark: `RTU-${n}`, at, height: units.ft(14), rotationDeg: turn });
      const below = equipment.place(ctx, { level, type: boxType, mark: `PB-${n}`, at, height: units.ft(9), rotationDeg: turn });

      // Connector to connector, no points and no height: one plumb piece between the two openings.
      const drop = routes.along(ctx, {
        id: `sa-drop-${n}`, level, domain: "duct", size: routes.rect(OPENING.width, OPENING.height),
        system: { id: "sa-unit-drop", kind: "supply_air", name: "Supply air (example)" },
        from: unit.connector("supply"), to: below.connector("feed"), points: [],
      });

      // The piece as drawn, against the opening as placed.
      const section = routes.section(ctx, drop.segment(1));
      const opening = parts.connectorAt(ctx, unit.id, "supply");
      if (!opening.widthAxis) throw new Error(`RTU-${n}'s supply opening declares no width direction.`);
      const along = Math.abs(section.widthAxis.x * opening.widthAxis.x + section.widthAxis.y * opening.widthAxis.y + section.widthAxis.z * opening.widthAxis.z);
      if (!section.plumb || along < 0.999) {
        throw new Error(`The drop out of RTU-${n} is turned against its opening: the duct's width lies along ${JSON.stringify(section.widthAxis)}, the opening's along ${JSON.stringify(opening.widthAxis)}.`);
      }
      return { unit: `RTU-${n}`, segment: section.segmentId, turnedDeg: turn, ductWidthAxis: section.widthAxis, openingWidthAxis: opening.widthAxis, matches: true };
    });

    ctx.report("Drop sections against the unit openings", drops);
  },
});
