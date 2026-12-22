// SPDX-License-Identifier: Apache-2.0
/**
 * Stand a water heater on a curb over a slab, and change it afterwards.
 *
 * The script pours a floor slab and places two heaters on it. DEMO-WH-1 stands on the slab. DEMO-WH-2 stands on an
 * 18 in. stand: `onSlab` names the slab and `curb` the height between the slab top and the base of the unit.
 * The base is seated at the slab top plus the curb, and the stand is drawn under the unit's footprint and
 * stored on the part (`curbMm`), so it survives save and reopen and is read by the placement checks. Then
 * `equipment.setHost` lowers DEMO-WH-2's stand to 12 in. and takes DEMO-WH-1's host off the slab.
 *
 * This states how high a unit stands. It does not say what holds it up: the stand's strength, the anchorage,
 * any pan under the unit, and the clearances around it are the engineer's, and the 18 in. and 12 in. here are
 * figures for the example, not a requirement. For a roof unit, use the roof's id the same way.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server ("run this script"), or
 * `npm run example -- equipment-curb`.
 */
import { building, defineScript, equipment, units } from "@permitzip/bim-script";

// Keep this example clear of the Showcase building.
const at = (x: number, y: number) => ({ x: units.ft(1000 + x), y: units.ft(900 + y) });

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  run(ctx) {
    ctx.note({ publicNote: "Compare slab hosting and an adjustable water heater stand on a sample floor away from the building." });
    const level = building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const slab = building.floor(ctx, { level, points: [at(-5, -5), at(30, -5), at(30, 20), at(-5, 20)], thickness: units.in(6) });

    const wh1 = equipment.place(ctx, { level, type: "builtin:plumbing-water-heater-electric-tank@1", at: at(5, 8), onSlab: slab, mark: "DEMO-WH-1" });
    const wh2 = equipment.place(ctx, { level, type: "builtin:plumbing-water-heater-electric-tank@1", at: at(15, 8), onSlab: slab, curb: units.in(18), mark: "DEMO-WH-2" });

    // Change the stand afterwards, and take a unit off the slab.
    equipment.setHost(ctx, { parts: wh2, onSlab: slab, curb: units.in(12) });
    equipment.setHost(ctx, { parts: wh1, onSlab: null });
    ctx.label("DEMO-WH-2 stands on a 12 in. stand over the slab; DEMO-WH-1 is no longer hosted.");
  },
});
