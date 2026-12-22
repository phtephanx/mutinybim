// SPDX-License-Identifier: Apache-2.0
import { FIRE_ALARM_ADAPTER as ADAPTER, FIRE_ALARM_CIRCUIT_TYPES, isFireAlarmCircuit, panelOutputIssue } from "@permitzip/bim-pack-electrical";
import type { ScriptContext } from "./context";
import { onWorking, ScriptBuildError } from "./working";

/**
 * `fireAlarm`: fire-alarm circuits as the kernel's own logical service links.
 *
 * A circuit is a link from a fire-alarm control panel to its devices, with a
 * name and a type (SLC, NAC or IDC). It is a model relationship, not a
 * calculation: nothing here sizes a circuit, checks capacity or spacing, or
 * says a design complies with a code. The Electrical add-on's
 * `fire-alarm-connectivity` check reports a device with no circuit, a circuit
 * with no valid panel or type, and a device on a circuit type its own type
 * does not accept.
 */

export const FIRE_ALARM_CIRCUIT_TYPE_IDS = FIRE_ALARM_CIRCUIT_TYPES;
export type FireAlarmCircuitTypeId = (typeof FIRE_ALARM_CIRCUIT_TYPE_IDS)[number];

export interface FireAlarmCircuitSpec {
  /** SLC (signaling line), NAC (notification appliance) or IDC (initiating device). Distinct circuits: none implies another's wiring or limits. */
  readonly type: FireAlarmCircuitTypeId;
  /** The placed fire-alarm control panel the circuit belongs to. */
  readonly panel: string;
  /** Named fire-alarm output on the placed panel. Omit for a logical circuit without a selected terminal. */
  readonly sourcePort?: string;
  /** The placed devices on the circuit, in order. May be empty and added later with `addDevices`. */
  readonly devices?: readonly string[];
  /** The name printed for the circuit (`SLC-1`). Default: the circuit's id. */
  readonly name?: string;
}

function checkType(call: string, type: unknown): FireAlarmCircuitTypeId {
  if ((FIRE_ALARM_CIRCUIT_TYPE_IDS as readonly unknown[]).includes(type)) return type as FireAlarmCircuitTypeId;
  throw new ScriptBuildError(`${call}: type must be one of ${FIRE_ALARM_CIRCUIT_TYPE_IDS.join(", ")}, not ${JSON.stringify(type)}.`);
}

export const fireAlarm = {
  /**
   * Adds a fire-alarm circuit from a panel to devices and returns its id. The
   * panel and every device must be placed parts; a device can be on one
   * circuit. Whether a device accepts this circuit type is reported by the
   * connectivity check, not refused here.
   */
  addCircuit(ctx: ScriptContext, spec: FireAlarmCircuitSpec): string {
    const type = checkType("fireAlarm.addCircuit", spec.type);
    const port = spec.sourcePort;
    if (port !== undefined) {
      onWorking(ctx, "fireAlarm.addCircuit", ({ elements }) => {
        const panel = elements[spec.panel];
        if (panel?.kind !== "part") throw new ScriptBuildError("fireAlarm.addCircuit: select a placed panel.");
        const issue = panelOutputIssue(elements, panel, port, type);
        if (issue) throw new ScriptBuildError("fireAlarm.addCircuit: " + issue);
      });
    }
    const id = ctx.id("fa-circuit");
    ctx.edit({
      type: "create_service_link",
      linkId: id,
      sourceId: spec.panel,
      ...(port !== undefined ? { sourcePort: port } : {}),
      adapter: ADAPTER,
      members: (spec.devices ?? []).map((elementId) => ({ elementId })),
      ...(spec.name ? { description: spec.name } : {}),
      design: { [ADAPTER]: { circuitType: type, ...(spec.name ? { name: spec.name } : {}) } },
    });
    return id;
  },
  /** Puts more placed devices on an existing fire-alarm circuit. */
  addDevices(ctx: ScriptContext, circuitId: string, devices: readonly string[]): void {
    if (devices.length === 0) throw new ScriptBuildError("fireAlarm.addDevices: give at least one device.");
    const link = ctx.model.get(circuitId);
    if (!isFireAlarmCircuit(link)) {
      throw new ScriptBuildError(`fireAlarm.addDevices: ${circuitId} is not a fire-alarm circuit.`);
    }
    ctx.edit({ type: "add_link_members", linkId: circuitId, members: devices.map((elementId) => ({ elementId })) });
  },
};
