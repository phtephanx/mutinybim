// SPDX-License-Identifier: Apache-2.0
import { z } from "zod";
import { networkObject, type ControlPointType } from "../controls/points";
import { wiredPointsOf, type UnitControls, type UnitPoint } from "../controls/unit-controls";

/** The six assignments an `mechanical.rtu_controls` record holds itself, on a unit with no control points. */
export const RTU_POINTS = [
  { tag: "SF-CMD", io: "BO" }, { tag: "SF-STS", io: "BI" }, { tag: "SAT", io: "AI" },
  { tag: "ZT", io: "AI" }, { tag: "ZCO2", io: "AI" }, { tag: "OA-CMD", io: "AO" },
] as const;
export type RtuTag = typeof RTU_POINTS[number]["tag"];

/**
 * The object each mark of an `mechanical.rtu_controls` record stands for when
 * the record names no instance. It checks what is stored in one and nothing
 * else: a unit's BACnet list is its control points.
 */
const STORED_OBJECTS = {
  "SF-CMD": "BO1", "SF-STS": "BI1", SAT: "AI1", ZT: "AI2", ZCO2: "AI3", "OA-CMD": "AO1", OAT: "AI4", "OA-CFM": "AI5", "RELIEF-CFM": "AI7", "EA-CFM": "AI8",
  "EF-STS": "BI7", "EF-CMD": "BO6", "RELIEF-SP": "AV4", ZRH: "AI6", SAFETY: "BI3", OVR: "BI4", FILTER: "BI5", "COMM-FAIL": "BI6", "HTG-CMD": "BO2",
  "DX1-CMD": "BO3", "DX2-CMD": "BO4", "DH-CMD": "BO5", OCC: "BV1", ACK: "BV2", RESET: "BV3", "OA-SP": "AV1", "HTG-SP": "AV2", "CLG-SP": "AV3", MODE: "MSV1",
} as const;
type StoredTag = keyof typeof STORED_OBJECTS;
const storedTags = Object.keys(STORED_OBJECTS) as [StoredTag, ...StoredTag[]];

// ANSI/ASHRAE 135 §12.1.1. 4194303 is reserved. Instances repeat across object types.
const instance = z.number().int().min(0).max(4194302);
export const deviceSchema = z.object({ deviceId: instance, instances: z.partialRecord(z.enum(storedTags), instance) }).strict();
export type StoredDevice = z.output<typeof deviceSchema>;
/** By a point's id or its mark. */
export const mappingEdit = z.object({ deviceId: instance, instances: z.record(z.string().min(1).max(180), instance) }).partial().strict();

export function deviceProblem(device?: StoredDevice): string | null {
  if (!device) return null;
  const used = new Set<string>();
  for (const tag of storedTags) {
    const named = device.instances[tag];
    const key = named === undefined ? STORED_OBJECTS[tag] : STORED_OBJECTS[tag].replace(/\d+$/, "") + named;
    if (used.has(key)) return "BACnet object " + key + " is already assigned. Choose another instance for " + tag + ".";
    used.add(key);
  }
  return null;
}

/** Quote every cell and protect exported text from spreadsheet formula evaluation. */
export function csvRows(rows: string[][]) {
  return rows.map(row => row.map(s => '"' + (/^\s*[=+@-]/.test(s) ? "'" : "") + s.replace(/"/g, '""') + '"').join(",")).join("\r\n") + "\r\n";
}

const OBJECT_TYPES: Readonly<Record<ControlPointType, string>> = {
  AI: "analog-input", AO: "analog-output", BI: "binary-input", BO: "binary-output",
  AV: "analog-value", BV: "binary-value", MSV: "multi-state-value",
};

export interface BacnetPoint {
  /** The control point's id, or null while it is only proposed. */
  readonly id: string | null;
  /** What `configure_rtu` takes for this point; null until someone adds it. */
  readonly key: string | null;
  readonly tag: string;
  readonly name: string;
  readonly device: string;
  readonly objectType: string;
  /** Null when no record gives one. */
  readonly instance: number | null;
  /** The network object as stored: "AI:4", or another protocol's own ("40012"). */
  readonly object: string;
  readonly property: string;
  readonly access: string;
  /** The controller terminal; "" when open. A network value has none. */
  readonly channel: string;
  readonly wired: boolean;
  readonly unit: string;
  readonly setpoint: string;
  readonly trend: string;
  readonly alarm: string;
  readonly furnished: string;
  readonly description: string;
  /** It is on a BACnet device, at an instance, and a wired one is on a terminal. */
  readonly mapped: boolean;
}

/** The key an edit names a point by: its own id, or its mark in an older record. */
export const pointKey = (p: UnitPoint): string | null => p.older ?? p.id;

/** A unit's BACnet objects: its control points, wired ones first, by type and instance. Nothing here is made up; what no record gives is open. */
export function rtuMap(equipment: string, controller: string, network: string, deviceId: number | null, controls: UnitControls | null) {
  const row = (p: UnitPoint, wired: boolean): BacnetPoint => {
    const object = networkObject(p.network);
    const bacnet = object && object.type in OBJECT_TYPES ? object : null;
    return {
      id: p.id, key: pointKey(p), tag: p.tag, name: p.name, device: p.device,
      objectType: OBJECT_TYPES[(bacnet?.type ?? p.type) as ControlPointType] ?? p.type, instance: bacnet?.instance ?? null, object: p.network,
      property: "Present_Value", access: p.access || "Read", channel: p.terminal, wired,
      unit: p.units && p.range ? `${p.units}, ${p.range}` : p.units || p.range, setpoint: p.setpoint, trend: p.trend, alarm: p.alarm, furnished: p.furnished, description: p.fieldCheck,
      mapped: network !== "" && deviceId !== null && bacnet !== null && (!wired || p.terminal !== ""),
    };
  };
  const listed = (points: readonly UnitPoint[], wired: boolean) => points.map(p => row(p, wired))
    .sort((a, b) => a.objectType.localeCompare(b.objectType, "en-US") || (a.instance ?? Infinity) - (b.instance ?? Infinity) || 0);
  const points = controls ? [...listed(wiredPointsOf(controls), true), ...listed(controls.values, false)] : [];
  const csv = csvRows([
    ["Equipment", "Controller", "Network", "Device ID", "Object name", "Tag", "Function", "Device", "Object type", "Instance", "Property",
      "BAS access", "Terminal", "Units or states", "Setpoint", "Trend", "Alarm", "Field check", "Status"],
    ...points.map(p => [equipment, controller, network, String(deviceId ?? ""), equipment + "-" + p.tag, p.tag, p.name, p.device, p.objectType,
      p.instance === null ? p.object : String(p.instance), p.property, p.access, p.channel, p.unit, p.setpoint, p.trend, p.alarm, p.description, p.mapped ? "Assigned" : "Open"]),
  ]);
  return { deviceId, points, csv };
}
