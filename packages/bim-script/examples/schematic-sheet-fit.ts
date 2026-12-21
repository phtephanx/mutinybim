// SPDX-License-Identifier: Apache-2.0
/**
 * Fit an HVAC system schematic to a sheet.
 *
 * A live diagram isn't drawn to a scale: its text and symbols are drawn at
 * print size, so it prints at its own size and `documents.place` refuses a
 * drawing scale for it. Read the size it prints at with
 * `documents.printedSize`, place it so its frame starts inside the border,
 * and proof the sheet: the frame the proof checks is the size the script
 * read. A schematic with nothing to draw yet prints a 4 in x 2 in frame.
 *
 * Run it: `npm run example -- schematic-sheet-fit`.
 */
import { building, defineScript, documents, equipment, mechanical, parts, routes, units } from "@permitzip/bim-script";

const ft = units.ft;
const at = (x: number, y: number) => ({ x: ft(x), y: ft(y) });
/** Room from the sheet's top-left corner to the first frame, paper mm (inside the 1/2 in border). */
const MARGIN_MM = 40;

export default defineScript({
  kind: "route",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    // A one-room building with a rooftop unit ducted down into it.
    const level = building.level(ctx, { name: "Level 1", elevation: ft(0) });
    building.walls(ctx, { level, points: [at(0, 0), at(40, 0), at(40, 30), at(0, 30)], closed: true, thickness: units.in(8), height: ft(14) });
    const duct = routes.rect(units.in(16), units.in(12));
    const rtu = parts.part("Rooftop unit", { type: "5 ton", category: "mechanical_equipment" });
    rtu.box({ length: units.in(90), width: units.in(48), height: units.in(40) });
    for (const [id, label, systemKind, x] of [["supply", "Supply", "supply_air", -20], ["return", "Return", "return_air", 20]] as const) {
      rtu.connector("bottom", { id, label, domain: "duct", systemKind, shape: "rect", width: units.in(16), height: units.in(12), offset: [units.in(x), units.in(0)] });
    }
    ctx.edit({ type: "save_part_types", label: "Rooftop unit, 5 ton", types: [{ typeId: "example.rtu.5t", definition: rtu.build() }] });
    const unit = equipment.place(ctx, { level, type: "example.rtu.5t", at: at(20, 15), height: ft(14), mark: "RTU-1" });
    routes.along(ctx, { level, domain: "duct", size: duct, system: { id: "sa-1", kind: "supply_air", name: "Supply air" }, height: ft(11), from: unit.connector("supply"), points: [at(10, 15), at(4, 15)] });
    routes.along(ctx, { level, domain: "duct", size: duct, system: { id: "ra-1", kind: "return_air", name: "Return air" }, height: ft(11), from: unit.connector("return"), points: [at(30, 15), at(36, 15)] });

    // The schematic of what RTU-1 serves, and a hydronic schematic with nothing to draw yet.
    const air = mechanical.createSchematicView(ctx, { kind: "hvac_system_schematic", name: "RTU-1 HVAC System Schematic", systemScope: "RTU-1" });
    const water = mechanical.createSchematicView(ctx, { kind: "hydronic_schematic", name: "Hydronic Schematic" });

    // Its printed size (scale: null, not to scale) places it: the centre is half a frame in from the margin.
    const airSize = documents.printedSize(ctx, air.viewId);
    const waterSize = documents.printedSize(ctx, water.viewId);
    const sheet = documents.sheet(ctx, { number: "M-601", name: "HVAC SCHEMATICS", discipline: "mechanical" });
    documents.place(ctx, sheet, air.viewId, { x: units.mm(MARGIN_MM + airSize.widthMm / 2), y: units.mm(MARGIN_MM + airSize.heightMm / 2) });
    documents.place(ctx, sheet, water.viewId, { x: units.mm(MARGIN_MM + waterSize.widthMm / 2), y: units.mm(MARGIN_MM + airSize.heightMm + 30 + waterSize.heightMm / 2) });

    // What prints: each frame, the sheet's layout boxes, and Print Proof's frame checks agree with the sizes read above.
    const placed = documents.printedSize(ctx, air.viewId).placed;
    const proof = documents.proofSheet(ctx, sheet, { kinds: ["viewport_overhang", "viewport_overlap"] });
    ctx.report("RTU-1 schematic", { ...airSize, placed });
    ctx.report("Empty hydronic schematic", waterSize);
    ctx.report(`Sheet ${proof.sheetNumber}: ${proof.totalFindings} frame finding(s)`, proof.findings);
    ctx.label(`Schematics placed on M-601 at their own size (${Math.round(airSize.widthMm)} x ${Math.round(airSize.heightMm)} mm and ${Math.round(waterSize.widthMm)} x ${Math.round(waterSize.heightMm)} mm)`);
  },
});
