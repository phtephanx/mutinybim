// SPDX-License-Identifier: Apache-2.0
/**
 * Model a fire-alarm control panel, its devices and its circuits, and see
 * what the model leaves unconnected.
 *
 * The script places a control panel, two smoke detectors, a manual pull
 * station and a horn/strobe on a plain level, then adds an SLC (signaling
 * line circuit) for the detectors and pull station and an NAC (notification
 * appliance circuit) for the horn/strobe, both from the panel. A third
 * detector is left off every circuit on purpose: the
 * `fire-alarm-connectivity` check reports it.
 *
 * This is connectivity only. A circuit here is a stored relationship between
 * a panel and devices, not a drawn line and not a calculation. Nothing in it
 * checks device spacing, circuit capacity, power or battery needs, notification
 * coverage, manufacturer compatibility or any code. The starter device types
 * carry no manufacturer, current or rating data; use your own types for that.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- fire-alarm-circuits`.
 */
import { building, defineScript, equipment, fireAlarm, units } from "@permitzip/bim-script";

const at = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });

export default defineScript({
  kind: "layout",
  reads: { levels: true },
  parameters: {},
  notes: { publicNote: "Placed generic fire-alarm devices and two logical circuits. SD-3 remains unassigned for review." },
  run(ctx) {
    ctx.label("Add two sample alarm circuits and leave SD-3 unassigned for review");
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.ft(0) });

    const panel = equipment.place(ctx, { level, type: "builtin:fire-alarm-control-panel@1", at: at(2, 2), height: units.ft(4), mark: "FACP-1" });
    const sd1 = equipment.place(ctx, { level, type: "builtin:fire-alarm-smoke-detector@1", at: at(10, 4), height: units.ft(9), mark: "SD-1" });
    const sd2 = equipment.place(ctx, { level, type: "builtin:fire-alarm-smoke-detector@1", at: at(20, 4), height: units.ft(9), mark: "SD-2" });
    const ps1 = equipment.place(ctx, { level, type: "builtin:fire-alarm-pull-station@1", at: at(2, 12), height: units.ft(4), mark: "PS-1" });
    const hs1 = equipment.place(ctx, { level, type: "builtin:fire-alarm-horn-strobe@1", at: at(14, 12), height: units.ft(7), mark: "HS-1" });
    // Left off every circuit on purpose.
    equipment.place(ctx, { level, type: "builtin:fire-alarm-smoke-detector@1", at: at(30, 4), height: units.ft(9), mark: "SD-3" });

    // Circuit types are distinct: an SLC for the initiating devices here, an NAC for the notification appliance.
    const slc = fireAlarm.addCircuit(ctx, { type: "SLC", panel: panel.id, devices: [sd1.id, sd2.id], name: "SLC-1" });
    fireAlarm.addDevices(ctx, slc, [ps1.id]);
    fireAlarm.addCircuit(ctx, { type: "NAC", panel: panel.id, devices: [hs1.id], name: "NAC-1" });
  },
});
