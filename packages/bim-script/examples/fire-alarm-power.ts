// SPDX-License-Identifier: Apache-2.0
/**
 * Total the currents a fire-alarm panel's devices declare, check the far-end
 * voltage of one circuit, and estimate battery amp-hours for a starting layout.
 *
 * The script places a control panel and the devices on an SLC and an NAC,
 * each initially stating its own current, then asks the Electrical add-on for the
 * declared loads, the DC voltage drop to the far end of the NAC, and the
 * battery amp-hours the panel's load needs for the standby and alarm hours
 * given. Adding detector SD-3 without a current then leaves totals incomplete (null),
 * never zero; the reads say which device it is.
 *
 * Every number in this script (the currents, the 24 V supply, the 500 ft run,
 * the 3.2 ohm per 1000 ft, the 24 hours, 15 minutes and 1.2 margin) is a
 * figure for the example only. They are not product data and not code
 * values. Use the ones your products, wire and authority give. The voltage
 * drop takes all the circuit's current at the far end of two conductors, and
 * the battery figure is a plain sum times a margin. Neither checks a code, a
 * listing, a circuit class's wiring rules or a manufacturer's limit.
 *
 * Run it: paste it to an assistant connected to the MutinyBIM tool server
 * ("run this script"), or `npm run example -- fire-alarm-power`.
 */
import { building, defineScript, equipment, fireAlarm, units } from "@permitzip/bim-script";

const at = (x: number, y: number) => ({ x: units.ft(x), y: units.ft(y) });

export default defineScript({
  kind: "layout",
  reads: { all: true },
  parameters: {},
  notes: { publicNote: "Sample alarm currents. Detector SD-3 has no rating, so panel battery capacity remains unknown." },
  run(ctx) {
    ctx.label("Check one alarm circuit and show why the panel load is incomplete");
    const level = ctx.model.levels()[0]?.id ?? building.level(ctx, { name: "Level 1", elevation: units.ft(0) });
    const panel = equipment.place(ctx, { level, type: "builtin:fire-alarm-control-panel@1", at: at(2, 2), height: units.ft(4), mark: "FACP-EXAMPLE", values: { fire_alarm_standby_a: 0.1, fire_alarm_alarm_a: 0.2, fire_alarm_battery_ah: 7 } });
    const sd1 = equipment.place(ctx, { level, type: "builtin:fire-alarm-smoke-detector@1", at: at(10, 4), height: units.ft(9), mark: "SD-1", values: { fire_alarm_standby_a: 0.001, fire_alarm_alarm_a: 0.002 } });
    const sd2 = equipment.place(ctx, { level, type: "builtin:fire-alarm-smoke-detector@1", at: at(20, 4), height: units.ft(9), mark: "SD-2", values: { fire_alarm_standby_a: 0.001, fire_alarm_alarm_a: 0.002 } });
    const hs1 = equipment.place(ctx, { level, type: "builtin:fire-alarm-horn-strobe@1", at: at(14, 12), height: units.ft(7), mark: "HS-1", values: { fire_alarm_standby_a: 0, fire_alarm_alarm_a: 0.075, fire_alarm_min_voltage_v: 16 } });
    fireAlarm.addCircuit(ctx, { type: "SLC", panel: panel.id, devices: [sd1.id, sd2.id], name: "SLC-1" });
    const nac = fireAlarm.addCircuit(ctx, { type: "NAC", panel: panel.id, devices: [hs1.id], name: "NAC-1" });

    // Initial layout only. Once SD-3 is added, this number is no longer valid.
    ctx.report("Before SD-3 only, superseded by incomplete final panel load", ctx.read("fire_alarm.battery", { panel: panel.id, standbyHours: 24, alarmHours: 0.25, margin: 1.2 }));

    // Declares no current: its circuit's totals stay incomplete until it does.
    const sd3 = equipment.place(ctx, { level, type: "builtin:fire-alarm-smoke-detector@1", at: at(30, 4), height: units.ft(9), mark: "SD-3" });

    fireAlarm.addCircuit(ctx, { type: "SLC", panel: panel.id, devices: [sd3.id], name: "SLC-2" });

    // Declared loads per circuit and panel; SLC-2 and the panel total are null (incomplete), with SD-3 named.
    ctx.report("Fire-alarm loads", ctx.read("fire_alarm.loads", { panel: panel.id }));
    // 0.075 A over 500 ft of 3.2 ohm per 1000 ft on a 24 V supply: 0.24 V, 23.76 V at the far end.
    ctx.report("NAC-1 far-end voltage", ctx.read("fire_alarm.voltage_drop", { circuit: nac, state: "alarm", supplyV: 24, lengthFt: 500, ohmPerKft: 3.2 }));
  },
});
