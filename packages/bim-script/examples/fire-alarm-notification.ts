// SPDX-License-Identifier: Apache-2.0
/**
 * List the notification appliances in each space and the outputs each one
 * declares, visual and audible apart.
 *
 * The script draws three spaces, places a horn/strobe in each of the first two
 * and a third outside all three, and gives them different declared outputs: one states a visual and an
 * audible rating, one only a visual rating, one neither. It then asks the
 * Electrical add-on for the inventory. Each space reports how many appliances
 * declare a visual output, how many an audible output, and names those that
 * do not. A third, empty space is listed with none.
 *
 * This is an inventory, not a coverage check. Every space reports coverage as
 * "unverified": the model holds no requirement for what a space needs, no
 * reach for an appliance and no product data, so none is assumed, and a space is
 * never reported as covered or as failing. The 75 cd, 15 cd and 85 dBA here are
 * figures for the example only. They are not product data and not code values;
 * use what your product's data sheet states.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- fire-alarm-notification`.
 */
import { building, defineScript, equipment, units } from "@permitzip/bim-script";

const at = (x: number, y: number) => ({ x: units.ft(2400 + x), y: units.ft(2400 + y) });
const box = (x0: number, x1: number) => [at(x0, 0), at(x1, 0), at(x1, 20), at(x0, 20)];

export default defineScript({
  kind: "layout",
  reads: { levels: true, kinds: ["level", "part", "part_type", "room", "space"] },
  notes: { publicNote: "Compare declared horn/strobe ratings in sample spaces. Coverage remains unverified." },
  parameters: {},
  run(ctx) {
    ctx.label("Compare visual and audible declarations in three sample spaces");
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    building.space(ctx, { level, number: "FA-101", name: "Office", outline: box(0, 20) });
    building.space(ctx, { level, number: "FA-102", name: "Corridor", outline: box(20, 40) });
    building.space(ctx, { level, number: "FA-103", name: "Storage", outline: box(40, 60) });

    equipment.place(ctx, { level, type: "builtin:fire-alarm-horn-strobe@1", at: at(10, 10), height: units.ft(7), mark: "FA-N-HS-1", values: { fire_alarm_visual_cd: 75, fire_alarm_audible_dba: 85 } });
    // Visual rating only: counted under visual, named as having no audible rating.
    equipment.place(ctx, { level, type: "builtin:fire-alarm-horn-strobe@1", at: at(30, 10), height: units.ft(7), mark: "FA-N-HS-2", values: { fire_alarm_visual_cd: 15 } });
    // States neither, and stands in no space.
    equipment.place(ctx, { level, type: "builtin:fire-alarm-horn-strobe@1", at: at(80, 10), height: units.ft(7), mark: "FA-N-HS-3" });

    ctx.report("Notification appliances by space", ctx.read("fire_alarm.notification", {}));
  },
});
